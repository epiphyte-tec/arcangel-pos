import { Inject, Injectable } from '@nestjs/common';
import { withAuthLookup } from '../database/auth-lookup';
import { DATABASE, withTenant } from '@arcangel/database';
import type { Database } from '../database/database';
import { InvalidRefreshTokenError } from './auth.errors';
import { AuthRepository } from './auth.repository';
import type { LoginResult } from './auth.service';
import { TokenService } from './token.service';

const USER_AGENT_MAX_LENGTH = 300;

export interface SessionInput {
  refreshToken: string;
  ipAddress: string | null;
  userAgent: string | null;
}

/** Resultado del canje dentro de la transacción (paso 6). */
type RedeemOutcome = { ok: true; refreshToken: string } | { ok: false };

/**
 * Renovación (rotación) y cierre de sesiones con refresh tokens.
 *
 * Igual que en AuthService: las búsquedas van en `withAuthLookup` (aún no se
 * conoce el tenant) y las escrituras en `withTenant` con el tenant del token.
 *
 * Los errores que deben dejar rastro (revocar la familia, registrar el reúso)
 * se lanzan DESPUÉS de que `withTenant` hace commit. Si se lanzaran dentro, la
 * transacción haría rollback y se desharía la revocación: justo lo que
 * protege contra un token robado.
 *
 * Nunca registra en logs los tokens ni sus hashes.
 */
@Injectable()
export class SessionsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly repository: AuthRepository,
    private readonly tokens: TokenService,
  ) {}

  async refresh(input: SessionInput): Promise<LoginResult> {
    const userAgent =
      input.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null;
    const { ipAddress } = input;

    // 1. Buscar por hash: en la base nunca está el token, solo su SHA-256.
    const tokenHash = this.tokens.hashRefreshToken(input.refreshToken);
    const current = await withAuthLookup(this.db, (trx) =>
      this.repository.findRefreshTokenByHash(trx, tokenHash),
    );

    // 2. Desconocido o revocado: nada que registrar, el mismo 401.
    if (!current || current.revoked_at) {
      throw new InvalidRefreshTokenError();
    }

    const event = {
      tenantId: current.tenant_id,
      userId: current.user_id,
      ipAddress,
      userAgent,
    };

    // 3. Ya usado: alguien presentó un token que ya se había canjeado.
    //    No sabemos si es el cliente legítimo o un atacante, así que se
    //    revoca la familia entera y los dos tienen que volver a iniciar sesión.
    if (current.used_at) {
      await withTenant(this.db, current.tenant_id, async (trx) => {
        await this.repository.revokeRefreshTokenFamily(
          trx,
          current.family_id,
          'reuse_detected',
        );
        await this.repository.insertAuthEvent(trx, {
          ...event,
          type: 'token_reuse_detected',
        });
      });
      throw new InvalidRefreshTokenError();
    }

    // 4. Vencido.
    if (current.expires_at <= new Date()) {
      throw new InvalidRefreshTokenError();
    }

    // 5. Usuario o tienda desactivados después del login: se cierra la sesión.
    if (current.user_status !== 'active' || current.tenant_status !== 'active') {
      await withTenant(this.db, current.tenant_id, (trx) =>
        this.repository.revokeRefreshTokenFamily(
          trx,
          current.family_id,
          'user_inactive',
        ),
      );
      throw new InvalidRefreshTokenError();
    }

    // 6. Canjear y rotar en una sola transacción.
    // El tipo del resultado va en el callback: withTenant<DB, T> deduce DB del
    // Kysely y T de lo que regresa `work`.
    const outcome = await withTenant(
      this.db,
      current.tenant_id,
      async (trx): Promise<RedeemOutcome> => {
        // El orden importa: siempre la fila del usuario primero y los tokens
        // después, igual que PasswordChangeService (updatePassword y luego
        // revokeOtherUserSessions). Con el orden invertido, este refresh
        // tendría el token y esperaría al usuario mientras la revocación tiene
        // al usuario y espera el token: un deadlock.
        const userActive = await this.repository.lockUserForSession(
          trx,
          current.user_id,
        );

        // Lo dieron de baja entre el paso 1 y aquí: la baja ya revocó sus
        // sesiones, así que no hay nada que escribir.
        if (!userActive) {
          return { ok: false };
        }

        const redeemed = await this.repository.markRefreshTokenUsed(
          trx,
          current.id,
        );

        // Otra petición lo canjeó entre el paso 1 y este UPDATE. Se trata
        // como reúso, pero el error se lanza afuera: aquí solo regresamos la
        // señal para que el commit guarde la revocación y el evento.
        if (!redeemed) {
          await this.repository.revokeRefreshTokenFamily(
            trx,
            current.family_id,
            'reuse_detected',
          );
          await this.repository.insertAuthEvent(trx, {
            ...event,
            type: 'token_reuse_detected',
          });
          return { ok: false };
        }

        const next = this.tokens.createRefreshToken();
        await this.repository.insertRefreshToken(trx, {
          tenantId: current.tenant_id,
          userId: current.user_id,
          tokenHash: next.tokenHash,
          familyId: current.family_id, // misma sesión, misma familia
          deviceName: current.device_name,
          // Se hereda expires_at y se ignora el de createRefreshToken: la
          // sesión tiene una vida máxima absoluta (14 días desde el login).
          // Si cada rotación la extendiera, un token robado y refrescado a
          // tiempo daría acceso para siempre sin volver a pedir contraseña.
          expiresAt: current.expires_at,
        });
        await this.repository.insertAuthEvent(trx, {
          ...event,
          type: 'token_refreshed',
        });
        return { ok: true, refreshToken: next.token };
      },
    );

    if (!outcome.ok) {
      throw new InvalidRefreshTokenError();
    }

    // Después del commit: firmar un JWT no toca la base.
    const access = await this.tokens.issueAccessToken({
      userId: current.user_id,
      tenantId: current.tenant_id,
      role: current.role,
      sessionId: current.family_id
    });

    return {
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken: outcome.refreshToken,
      user: {
        id: current.user_id,
        displayName: current.display_name,
        role: current.role,
        tenantId: current.tenant_id,
      },
    };
  }

  /**
   * Cierra la sesión: revoca la familia completa del token.
   *
   * Es idempotente y no revela nada: un token desconocido, ya revocado o
   * vencido termina igual que uno válido (el controller responde 204). Si
   * respondiera distinto, el endpoint serviría para probar si un token robado
   * sigue vivo, sin el costo ni el rastro de intentar un refresh. Además, al
   * cliente le basta saber que, después de la llamada, ese token ya no sirve.
   */
  async logout(input: SessionInput): Promise<void> {
    const userAgent =
      input.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null;

    const tokenHash = this.tokens.hashRefreshToken(input.refreshToken);
    const current = await withAuthLookup(this.db, (trx) =>
      this.repository.findRefreshTokenByHash(trx, tokenHash),
    );

    if (!current) {
      return;
    }

    await withTenant(this.db, current.tenant_id, async (trx) => {
      // 0 filas si ya estaba revocada: no es un error.
      await this.repository.revokeRefreshTokenFamily(
        trx,
        current.family_id,
        'logout',
      );
      await this.repository.insertAuthEvent(trx, {
        tenantId: current.tenant_id,
        userId: current.user_id,
        type: 'logout',
        ipAddress: input.ipAddress,
        userAgent,
      });
    });
  }
}
