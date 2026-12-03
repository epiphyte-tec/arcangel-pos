import { Injectable } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type {
  AuthEventType,
  DB,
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

/**
 * Lecturas y escrituras del login.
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
}
