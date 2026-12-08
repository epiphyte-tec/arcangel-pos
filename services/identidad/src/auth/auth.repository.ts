import { Injectable } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type {
  AuthEventType,
  DB,
  RevokeReason,
  TenantStatus,
  UserRole,
  UserStatus,
} from '../database/db.types';

export interface UserForLogin {
  id: string;
  tenant_id: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
  status: UserStatus;
  locked_until: Date | null;
  tenant_status: TenantStatus;
}

export interface LockPolicy {
  maxAttempts: number;
  lockMinutes: number;
}

export interface InsertRefreshTokenData {
  tenantId: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  deviceName: string | null;
  expiresAt: Date;
}

export interface InsertAuthEventData {
  tenantId: string | null;
  userId: string | null;
  type: AuthEventType;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface RefreshTokenForRefresh {
  id: string;
  tenant_id: string;
  user_id: string;
  family_id: string;
  device_name: string | null;
  expires_at: Date;
  used_at: Date | null;
  revoked_at: Date | null;
  display_name: string;
  role: UserRole;
  user_status: UserStatus;
  tenant_status: TenantStatus;
}

/**
 * Lecturas, escrituras y sesiones del login.
 * No abre transacciones ni decide reglas: el service abre la transacción
 * (`withAuthLookup` para buscar, `withTenant` para escribir) y pasa `trx`.
 */
@Injectable()
export class AuthRepository {
  /**
   * Busca al usuario por correo, junto con el estado de su tienda.
   * `users.email` es único en todo el sistema y la base exige minúsculas
   * (CHECK email = lower(email)): el service debe normalizar el correo antes.
   */
  findUserForLogin(
    trx: Transaction<DB>,
    email: string,
  ): Promise<UserForLogin | undefined> {
    return trx
      .selectFrom('users')
      .innerJoin('tenants', 'tenants.id', 'users.tenant_id')
      .select([
        'users.id',
        'users.tenant_id',
        'users.display_name',
        'users.password_hash',
        'users.role',
        'users.status',
        'users.locked_until',
        'tenants.status as tenant_status',
      ])
      .where('users.email', '=', email)
      .executeTakeFirst();
  }

  /**
   * Registra un intento fallido en un solo UPDATE atómico.
   * En el SET, `failed_login_count` siempre es el valor ANTERIOR de la fila,
   * así que las dos expresiones CASE evalúan la misma condición.
   * Regresa `locked_until` ya actualizado (null si no se bloqueó).
   */
  async registerFailedAttempt(
    trx: Transaction<DB>,
    userId: string,
    { maxAttempts, lockMinutes }: LockPolicy,
  ): Promise<{ lockedUntil: Date | null }> {
    const row = await trx
      .updateTable('users')
      .set({
        failed_login_count: sql<number>`
          case when failed_login_count + 1 >= ${maxAttempts}
               then 0
               else failed_login_count + 1
          end`,
        // make_interval recibe los minutos como parámetro ($n): nunca se
        // concatenan en el texto del SQL.
        locked_until: sql<Date | null>`
          case when failed_login_count + 1 >= ${maxAttempts}
               then now() + make_interval(mins => ${lockMinutes})
               else locked_until
          end`,
      })
      .where('id', '=', userId)
      .returning('locked_until')
      .executeTakeFirst();

    // 0 filas = el usuario no existe o la transacción no tiene app.tenant_id
    // (RLS oculta la fila sin lanzar error, p. ej. si se llamó dentro de
    // withAuthLookup). Es un error de programación: mejor fallar que ignorarlo.
    if (!row) {
      throw new Error(`registerFailedAttempt no actualizó al usuario ${userId}.`);
    }

    return { lockedUntil: row.locked_until };
  }

  async registerSuccessfulLogin(
    trx: Transaction<DB>,
    userId: string,
  ): Promise<void> {
    const result = await trx
      .updateTable('users')
      .set({
        failed_login_count: 0,
        locked_until: null,
        last_login_at: sql<Date>`now()`,
      })
      .where('id', '=', userId)
      .executeTakeFirst();

    // Mismo motivo que en registerFailedAttempt.
    if (result.numUpdatedRows === 0n) {
      throw new Error(
        `registerSuccessfulLogin no actualizó al usuario ${userId}.`,
      );
    }
  }

  async insertRefreshToken(
    trx: Transaction<DB>,
    data: InsertRefreshTokenData,
  ): Promise<void> {
    await trx
      .insertInto('refresh_tokens')
      .values({
        tenant_id: data.tenantId,
        user_id: data.userId,
        token_hash: data.tokenHash,
        family_id: data.familyId,
        device_name: data.deviceName,
        expires_at: data.expiresAt,
      })
      .execute();
  }

  /**
   * Acepta Kysely o Transaction: un login fallido con un correo que no existe
   * no tiene tienda ni transacción abierta, y se registra con tenant_id null
   * (la política de auth_events lo permite en su WITH CHECK).
   */
  async insertAuthEvent(
    executor: Kysely<DB> | Transaction<DB>,
    data: InsertAuthEventData,
  ): Promise<void> {
    await executor
      .insertInto('auth_events')
      .values({
        tenant_id: data.tenantId,
        user_id: data.userId,
        type: data.type,
        ip_address: data.ipAddress,
        user_agent: data.userAgent,
      })
      .execute();
  }

  /**
   * Busca un refresh token por su hash (SHA-256), junto con el usuario y la
   * tienda. Se llama dentro de `withAuthLookup`: todavía no se conoce el tenant.
   * Regresa el token aunque esté usado, revocado o vencido: decidir qué hacer
   * en cada caso (p. ej. detectar reúso) le toca al service.
   */
  findRefreshTokenByHash(
    trx: Transaction<DB>,
    tokenHash: string,
  ): Promise<RefreshTokenForRefresh | undefined> {
    return trx
      .selectFrom('refresh_tokens')
      .innerJoin('users', 'users.id', 'refresh_tokens.user_id')
      .innerJoin('tenants', 'tenants.id', 'refresh_tokens.tenant_id')
      .select([
        'refresh_tokens.id',
        'refresh_tokens.tenant_id',
        'refresh_tokens.user_id',
        'refresh_tokens.family_id',
        'refresh_tokens.device_name',
        'refresh_tokens.expires_at',
        'refresh_tokens.used_at',
        'refresh_tokens.revoked_at',
        'users.display_name',
        'users.role',
        'users.status as user_status',
        'tenants.status as tenant_status',
      ])
      .where('refresh_tokens.token_hash', '=', tokenHash)
      .executeTakeFirst();
  }

  /**
   * Marca el token como usado, solo si nadie lo ha usado ni revocado.
   * Regresa true si esta llamada lo marcó, false si ya estaba usado o revocado.
   *
   * La condición va en el WHERE y no en una lectura previa ("leer used_at,
   * y si es null, escribir"): entre la lectura y la escritura otra petición
   * podría usar el mismo token, y las dos verían null. En un solo UPDATE,
   * Postgres bloquea la fila: la segunda petición espera, vuelve a evaluar el
   * WHERE con el valor ya confirmado (used_at ya no es null) y afecta 0 filas.
   * Solo una petición puede ganar.
   *
   * Debe llamarse dentro de `withTenant`. Dentro de `withAuthLookup`, RLS
   * oculta la fila y regresa false sin error: el service lo confundiría con
   * un reúso del token.
   */
  async markRefreshTokenUsed(
    trx: Transaction<DB>,
    id: string,
  ): Promise<boolean> {
    const result = await trx
      .updateTable('refresh_tokens')
      .set({ used_at: sql<Date>`now()` })
      .where('id', '=', id)
      .where('used_at', 'is', null)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();

    return result.numUpdatedRows === 1n;
  }

  /**
   * Revoca todos los tokens de la familia que aún no están revocados.
   * Regresa cuántas filas cambió. 0 no es un error: la familia pudo haberse
   * revocado antes (otro reúso, un logout), y los ya revocados conservan su
   * fecha y motivo originales.
   * `reason` debe caber en revoked_reason (varchar(50)).
   */
  async revokeRefreshTokenFamily(
    trx: Transaction<DB>,
    familyId: string,
    reason: RevokeReason,
  ): Promise<number> {
    const result = await trx
      .updateTable('refresh_tokens')
      .set({
        revoked_at: sql<Date>`now()`,
        revoked_reason: reason,
      })
      .where('family_id', '=', familyId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();

    return Number(result.numUpdatedRows);
  }
}
