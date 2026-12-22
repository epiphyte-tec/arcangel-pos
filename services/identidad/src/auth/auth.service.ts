import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { withAuthLookup } from '../database/auth-lookup';
import { DATABASE, withTenant } from '@arcangel/database';
import type { Database } from '../database/database';
import type { UserRole } from '../database/db.types';
import { AccountLockedError, InvalidCredentialsError } from './auth.errors';
import { AuthRepository } from './auth.repository';
import { PasswordHasher } from './password-hasher.service';
import { TokenService } from './token.service';
import {
  LOCK_MINUTES,
  MAX_FAILED_ATTEMPTS,
  USER_AGENT_MAX_LENGTH,
} from './auth.constants';

export interface LoginInput {
  email: string;
  password: string;
  deviceName: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface LoginResult {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  user: {
    id: string;
    displayName: string;
    role: UserRole;
    tenantId: string;
  };
}

/**
 * Caso de uso de login. Las búsquedas van en `withAuthLookup` (aún no se
 * conoce el tenant) y las escrituras en `withTenant` con el tenant del usuario.
 *
 * Los errores que deben dejar rastro (intento fallido, bloqueo) se lanzan
 * DESPUÉS de que `withTenant` hace commit: si se lanzaran dentro, la
 * transacción haría rollback y el evento y el contador se perderían.
 *
 * Nunca registra en logs la contraseña, los hashes ni los tokens.
 */
@Injectable()
export class AuthService implements OnModuleInit {
  private decoyHash!: string;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly repository: AuthRepository,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  /**
   * Hash "señuelo": cuando el correo no existe, verificamos la contraseña
   * contra este hash y descartamos el resultado. Así, un correo inexistente
   * tarda lo mismo que uno real con contraseña incorrecta (Argon2 es lento a
   * propósito) y un atacante no puede enumerar correos midiendo el tiempo de
   * respuesta. Se calcula una vez al arrancar, con los mismos parámetros que
   * los hashes reales, a partir de una contraseña aleatoria que nadie conoce.
   */
  async onModuleInit(): Promise<void> {
    this.decoyHash = await this.hasher.hash(
      randomBytes(32).toString('base64url'),
    );
  }

  async login(input: LoginInput): Promise<LoginResult> {
    // La base exige correos en minúsculas (CHECK email = lower(email)).
    const email = input.email.trim().toLowerCase();
    const userAgent =
      input.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null;
    const { ipAddress } = input;

    // 1. Buscar al usuario sin tenant (única excepción a RLS, ADR-0002).
    const user = await withAuthLookup(this.db, (trx) =>
      this.repository.findUserForLogin(trx, email),
    );

    // 2. No existe: mismo costo de CPU que un usuario real y el mismo 401.
    if (!user) {
      await this.hasher.verify(this.decoyHash, input.password);
      await this.repository.insertAuthEvent(this.db, {
        tenantId: null,
        userId: null,
        type: 'login_failed',
        ipAddress,
        userAgent,
      });
      throw new InvalidCredentialsError();
    }

    const event = {
      tenantId: user.tenant_id,
      userId: user.id,
      ipAddress,
      userAgent,
    };

    // 3. Bloqueada: no se verifica la contraseña ni se suma un intento.
    if (user.locked_until && user.locked_until > new Date()) {
      await withTenant(this.db, user.tenant_id, (trx) =>
        this.repository.insertAuthEvent(trx, { ...event, type: 'login_failed' }),
      );
      throw new AccountLockedError(user.locked_until);
    }

    // 4. Verificar siempre, fuera de transacción (Argon2 tarda decenas de ms
    //    y no debe retener una conexión del pool), aunque el usuario o la
    //    tienda estén inactivos.
    const passwordOk = await this.hasher.verify(
      user.password_hash,
      input.password,
    );

    // 5. Contraseña incorrecta.
    if (!passwordOk) {
      const { lockedUntil } = await withTenant(
        this.db,
        user.tenant_id,
        async (trx) => {
          const result = await this.repository.registerFailedAttempt(
            trx,
            user.id,
            { maxAttempts: MAX_FAILED_ATTEMPTS, lockMinutes: LOCK_MINUTES },
          );
          await this.repository.insertAuthEvent(trx, {
            ...event,
            type: 'login_failed',
          });

          // registerFailedAttempt conserva locked_until si no bloqueó, así
          // que puede traer un bloqueo ANTERIOR ya vencido (el paso 3 lo dejó
          // pasar). Por eso no basta con "no es null": solo es un bloqueo
          // nuevo si es posterior a la hora actual.
          if (result.lockedUntil && result.lockedUntil > new Date()) {
            await this.repository.insertAuthEvent(trx, {
              ...event,
              type: 'account_locked',
            });
          }
          return result;
        },
      );

      if (lockedUntil && lockedUntil > new Date()) {
        throw new AccountLockedError(lockedUntil);
      }
      throw new InvalidCredentialsError();
    }

    // 6. Contraseña correcta, pero usuario o tienda inactivos: el mismo 401.
    if (user.status !== 'active' || user.tenant_status !== 'active') {
      await withTenant(this.db, user.tenant_id, (trx) =>
        this.repository.insertAuthEvent(trx, { ...event, type: 'login_failed' }),
      );
      throw new InvalidCredentialsError();
    }

    // 7. Éxito: sesión nueva, así que una familia de refresh tokens nueva.
    const refresh = this.tokens.createRefreshToken();
    // Una por login, dentro del método: a nivel de módulo se calcularía una
    // sola vez y todas las sesiones del proceso compartirían familia.
    const familyId = randomUUID();

    const loggedIn = await withTenant(
      this.db,
      user.tenant_id,
      async (trx): Promise<boolean> => {
        // Solo si el hash verificado en el paso 4 sigue siendo el vigente y el
        // usuario sigue activo: entre Argon2 y este UPDATE pudieron cambiar la
        // contraseña o darlo de baja (ver registerSuccessfulLogin).
        const registered = await this.repository.registerSuccessfulLogin(
          trx,
          user.id,
          user.password_hash,
        );

        // Perdió la carrera contra una revocación: sin refresh token. El 401
        // se lanza afuera, para que el commit guarde el evento.
        if (!registered) {
          await this.repository.insertAuthEvent(trx, {
            ...event,
            type: 'login_failed',
          });
          return false;
        }

        await this.repository.insertRefreshToken(trx, {
          tenantId: user.tenant_id,
          userId: user.id,
          tokenHash: refresh.tokenHash,
          familyId,
          deviceName: input.deviceName,
          expiresAt: refresh.expiresAt,
        });
        await this.repository.insertAuthEvent(trx, {
          ...event,
          type: 'login_succeeded',
        });
        return true;
      },
    );

    // Después del commit, el mismo 401 de siempre: no se revela la causa.
    if (!loggedIn) {
      throw new InvalidCredentialsError();
    }

    // Después del commit: firmar un JWT no toca la base.
    const access = await this.tokens.issueAccessToken({
      userId: user.id,
      tenantId: user.tenant_id,
      role: user.role,
      sessionId: familyId,
    });

    return {
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken: refresh.token,
      user: {
        id: user.id,
        displayName: user.display_name,
        role: user.role,
        tenantId: user.tenant_id,
      },
    };
  }
}
