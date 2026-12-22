import { Injectable } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type {
  AuthEventType,
  DB,
  TenantStatus,
  UserRole,
  UserStatus,
} from '../database/db.types';

/**
 * Motivos para revocar refresh tokens. Vive aquí y no en db.types.ts porque
 * ese archivo lo genera kysely-codegen, y en la base revoked_reason es
 * varchar(50), no un enum: el siguiente codegen borraría el tipo.
 */
export type RevokeReason =
  | 'logout'
  | 'reuse_detected'
  | 'user_inactive'
  | 'password_changed'
  | 'user_disabled'
  | 'password_reset'
  | 'admin_revoked';

export interface UserCredentials {
  password_hash: string;
  status: UserStatus;
  locked_until: Date | null;
}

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
  /**
   * Quien hizo el cambio, solo cuando es alguien distinto del usuario
   * afectado (p. ej. el dueño que da de alta a un vendedor). Se omite en
   * login, logout o cambio de la propia contraseña, y en el CLI.
   */
  actorUserId?: string;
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
 * Credenciales y sesiones: login, refresh, logout y cambio de contraseña.
 * No abre transacciones ni decide reglas: el service abre la transacción
 * (`withAuthLookup` para buscar sin tenant, `withTenant` para todo lo demás)
 * y pasa `trx`.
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

  /**
   * Registra el login exitoso, solo si el usuario sigue activo y con el mismo
   * hash que se verificó con Argon2. Regresa true si actualizó la fila.
   *
   * A diferencia de registerFailedAttempt, 0 filas es un resultado válido y
   * no un error de programación: Argon2 se verifica FUERA de la transacción
   * (tarda decenas de ms), y en ese intervalo alguien pudo cambiar la
   * contraseña o dar de baja al usuario y revocar sus sesiones. Si este UPDATE
   * no exigiera el hash y el estado, el login crearía una sesión nueva justo
   * después de esa revocación, con una contraseña que ya no es la vigente.
   *
   * Como es un UPDATE, Postgres bloquea la fila: si la revocación está en
   * curso, este UPDATE espera su commit y vuelve a evaluar el WHERE con los
   * valores nuevos.
   */
  async registerSuccessfulLogin(
    trx: Transaction<DB>,
    userId: string,
    verifiedPasswordHash: string,
  ): Promise<boolean> {
    const result = await trx
      .updateTable('users')
      .set({
        failed_login_count: 0,
        locked_until: null,
        last_login_at: sql<Date>`now()`,
      })
      .where('id', '=', userId)
      .where('password_hash', '=', verifiedPasswordHash)
      .where('status', '=', 'active')
      .executeTakeFirst();

    return result.numUpdatedRows === 1n;
  }

  /**
   * Bloquea la fila del usuario (FOR SHARE) hasta el commit, solo si sigue
   * activo. Regresa true si lo encontró.
   *
   * Quien revoca sesiones (cambio de contraseña, baja) modifica PRIMERO la
   * fila del usuario y después los tokens. Este bloqueo pone a los dos en
   * fila sobre la misma fila:
   * - Si la revocación llegó antes, el refresh espera su commit y encuentra
   *   al usuario inactivo (false) o, en el paso siguiente, su token ya
   *   revocado (markRefreshTokenUsed regresa false).
   * - Si el refresh llegó antes, la revocación espera a que haga commit y
   *   después revoca también el token nuevo que este refresh insertó.
   * Sin el bloqueo, la revocación podría leer los tokens antes de que exista
   * el nuevo, y ese token sobreviviría.
   *
   * FOR SHARE y no FOR UPDATE: dos bloqueos compartidos no chocan entre sí,
   * así que dos dispositivos del mismo usuario pueden renovar a la vez; solo
   * esperan a quien modifica la fila del usuario.
   */
  async lockUserForSession(
    trx: Transaction<DB>,
    userId: string,
  ): Promise<boolean> {
    const row = await trx
      .selectFrom('users')
      .select('id')
      .where('id', '=', userId)
      .where('status', '=', 'active')
      .forShare()
      .executeTakeFirst();

    return row !== undefined;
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
        // Solo se envía cuando alguien más hizo el cambio; si no, NULL.
        actor_user_id: data.actorUserId ?? null,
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

  /**
   * Credenciales del usuario autenticado (p. ej. para pedir la contraseña
   * actual antes de cambiarla). Se llama dentro de `withTenant`.
   *
   * Filtra por tenant_id además de id aunque RLS ya lo haga: defensa en
   * profundidad. Si RLS se desactivara por error (una política mal escrita,
   * una conexión con un rol que la ignora), esta consulta seguiría sin poder
   * leer un usuario de otra tienda.
   */
  findCredentialsById(
    trx: Transaction<DB>,
    tenantId: string,
    userId: string,
  ): Promise<UserCredentials | undefined> {
    return trx
      .selectFrom('users')
      .select(['password_hash', 'status', 'locked_until'])
      .where('tenant_id', '=', tenantId)
      .where('id', '=', userId)
      .executeTakeFirst();
  }

  /**
   * Guarda el hash nuevo y limpia el bloqueo: quien cambia la contraseña ya
   * demostró conocer la actual.
   */
  async updatePassword(
    trx: Transaction<DB>,
    userId: string,
    passwordHash: string,
  ): Promise<void> {
    const result = await trx
      .updateTable('users')
      .set({
        password_hash: passwordHash,
        password_changed_at: sql<Date>`now()`,
        failed_login_count: 0,
        locked_until: null,
      })
      .where('id', '=', userId)
      .executeTakeFirst();

    // Mismo motivo que en registerFailedAttempt: 0 filas es un error de
    // programación (usuario inexistente o transacción sin app.tenant_id).
    if (result.numUpdatedRows === 0n) {
      throw new Error(`updatePassword no actualizó al usuario ${userId}.`);
    }
  }

  /**
   * Revoca todas las sesiones del usuario excepto la familia `keepFamilyId`
   * (la sesión desde la que se hizo el cambio). Solo toca tokens aún no
   * revocados, para conservar la fecha y el motivo de revocaciones anteriores.
   * Regresa cuántas filas cambió; 0 no es un error (no había otras sesiones).
   */
  async revokeOtherUserSessions(
    trx: Transaction<DB>,
    userId: string,
    keepFamilyId: string,
    reason: RevokeReason,
  ): Promise<number> {
    const result = await trx
      .updateTable('refresh_tokens')
      .set({
        revoked_at: sql<Date>`now()`,
        revoked_reason: reason,
      })
      .where('user_id', '=', userId)
      .where('family_id', '<>', keepFamilyId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();

    return Number(result.numUpdatedRows);
  }

  /**
   * Revoca TODAS las sesiones del usuario, sin conservar ninguna (baja,
   * restablecimiento de contraseña o revocación por el dueño). Como
   * revokeOtherUserSessions, solo toca tokens aún no revocados y regresa
   * cuántas filas cambió; 0 no es un error.
   *
   * Debe llamarse DESPUÉS de bloquear o modificar la fila del usuario en la
   * misma transacción (ver lockUserForSession). Así un refresh simultáneo
   * espera a esta transacción y encuentra su token revocado, o termina antes
   * y su token nuevo ya es visible para este UPDATE. Con el orden invertido
   * (tokens primero, usuario después) habría deadlocks contra el refresh.
   */
  async revokeAllUserSessions(
    trx: Transaction<DB>,
    userId: string,
    reason: RevokeReason,
  ): Promise<number> {
    const result = await trx
      .updateTable('refresh_tokens')
      .set({
        revoked_at: sql<Date>`now()`,
        revoked_reason: reason,
      })
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();

    return Number(result.numUpdatedRows);
  }
}
