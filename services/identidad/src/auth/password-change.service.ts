import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database } from '../database/database.module';
import { withTenant } from '../database/tenant-transaction';
import type { AuthenticatedUser } from './access-token.verifier';
import {
  LOCK_MINUTES,
  MAX_FAILED_ATTEMPTS,
  USER_AGENT_MAX_LENGTH,
} from './auth.constants';
import {
  AccountLockedError,
  InvalidAccessTokenError,
  InvalidCurrentPasswordError,
  SamePasswordError,
} from './auth.errors';
import { AuthRepository } from './auth.repository';
import { PasswordHasher } from './password-hasher.service';

export interface ChangePasswordInput {
  user: AuthenticatedUser;
  currentPassword: string;
  newPassword: string;
  ipAddress: string | null;
  userAgent: string | null;
}

/**
 * Cambio de contraseña del usuario autenticado (POST /v1/me/password).
 *
 * Como en AuthService: Argon2 (verificar y hashear) corre fuera de cualquier
 * transacción, para no retener una conexión del pool decenas de ms; y los
 * errores que deben dejar rastro se lanzan DESPUÉS del commit, para que el
 * rollback no deshaga el intento fallido ni el evento.
 *
 * Nunca registra en logs las contraseñas ni los hashes.
 */
@Injectable()
export class PasswordChangeService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly repository: AuthRepository,
    private readonly hasher: PasswordHasher,
  ) {}

  async changePassword(input: ChangePasswordInput): Promise<void> {
    const { user, ipAddress } = input;
    const userAgent =
      input.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null;

    // 1. Antes de consultar nada: no tiene caso gastar Argon2 ni la base.
    if (input.newPassword === input.currentPassword) {
      throw new SamePasswordError();
    }

    // 2. Estado actual. El tenant sale del token (ADR-0002).
    const credentials = await withTenant(this.db, user.tenantId, (trx) =>
      this.repository.findCredentialsById(trx, user.tenantId, user.userId),
    );

    // El access token puede seguir vigente aunque el usuario ya se haya
    // borrado o deshabilitado: para la API, ese token ya no vale.
    if (!credentials || credentials.status !== 'active') {
      throw new InvalidAccessTokenError();
    }
    // Bloqueada: no se verifica ni se suma un intento, igual que en el login.
    if (credentials.locked_until && credentials.locked_until > new Date()) {
      throw new AccountLockedError(credentials.locked_until);
    }

    const event = {
      tenantId: user.tenantId,
      userId: user.userId,
      ipAddress,
      userAgent,
    };

    // 3. Contraseña actual, fuera de la transacción.
    const currentOk = await this.hasher.verify(
      credentials.password_hash,
      input.currentPassword,
    );

    if (!currentOk) {
      // Suma al MISMO contador que el login: si no, este endpoint sería una
      // forma de adivinar contraseñas sin límite con un token robado.
      const { lockedUntil } = await withTenant(
        this.db,
        user.tenantId,
        async (trx) => {
          const result = await this.repository.registerFailedAttempt(
            trx,
            user.userId,
            { maxAttempts: MAX_FAILED_ATTEMPTS, lockMinutes: LOCK_MINUTES },
          );
          await this.repository.insertAuthEvent(trx, {
            ...event,
            type: 'login_failed',
          });

          // Como en el login: lockedUntil puede traer un bloqueo anterior ya
          // vencido; solo es un bloqueo nuevo si es posterior a ahora.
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
      throw new InvalidCurrentPasswordError();
    }

    // 4. Hash nuevo, fuera de la transacción.
    const newHash = await this.hasher.hash(input.newPassword);

    // 5. Guardar y cerrar las demás sesiones, todo o nada.
    await withTenant(this.db, user.tenantId, async (trx) => {
      await this.repository.updatePassword(trx, user.userId, newHash);
      // Se conserva solo la sesión desde la que se hizo el cambio (el `sid`
      // del access token). Las demás pierden su refresh token; sus access
      // tokens siguen vivos hasta que venzan (máximo 15 minutos).
      await this.repository.revokeOtherUserSessions(
        trx,
        user.userId,
        user.sessionId,
        'password_changed',
      );
      await this.repository.insertAuthEvent(trx, {
        ...event,
        type: 'password_changed',
      });
    });
  }
}
