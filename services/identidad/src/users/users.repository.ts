import { Injectable } from '@nestjs/common';
import type { ExpressionBuilder, Transaction } from 'kysely';
import type { DB, UserRole, UserStatus } from '../database/db.types';

export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  status: UserStatus;
  last_login_at: Date | null;
  created_at: Date;
}

export interface ListUsersFilter {
  limit: number;
  offset: number;
  status?: UserStatus;
}

/** Campos editables de un usuario; los ausentes (undefined) no se tocan. */
export interface UserChanges {
  displayName?: string;
  role?: UserRole;
  status?: UserStatus;
}

export interface InsertUserData {
  tenantId: string;
  email: string;
  displayName: string;
  passwordHash: string;
  role: UserRole;
}

// Las mismas columnas en todas las lecturas y en el RETURNING del alta.
// Nunca password_hash ni los contadores de intentos (failed_login_count,
// locked_until): no salen de auth/.
const USER_COLUMNS = [
  'id',
  'email',
  'display_name',
  'role',
  'status',
  'last_login_at',
  'created_at',
] as const;

/**
 * Filtros comunes a list() y count(), para que el total de la paginación
 * siempre corresponda exactamente a las filas listadas.
 */
function userFilters(tenantId: string, status?: UserStatus) {
  return (eb: ExpressionBuilder<DB, 'users'>) => {
    // tenant_id explícito además de RLS: defensa en profundidad.
    const conditions = [eb('tenant_id', '=', tenantId)];
    if (status) {
      conditions.push(eb('status', '=', status));
    }
    return eb.and(conditions);
  };
}

/**
 * Lecturas y escrituras de los usuarios de una tienda. No abre transacciones:
 * el service las abre con `withTenant` y pasa `trx`. Todas las consultas
 * filtran por tenant_id además de RLS.
 */
@Injectable()
export class UsersRepository {
  list(trx: Transaction<DB>, tenantId: string, filter: ListUsersFilter): Promise<UserRow[]> {
    return trx
      .selectFrom('users')
      .select(USER_COLUMNS)
      .where(userFilters(tenantId, filter.status))
      .orderBy('display_name')
      .orderBy('id') // desempate: paginación estable si hay nombres repetidos
      .limit(filter.limit)
      .offset(filter.offset)
      .execute();
  }

  async count(trx: Transaction<DB>, tenantId: string, status?: UserStatus): Promise<number> {
    const { total } = await trx
      .selectFrom('users')
      .where(userFilters(tenantId, status))
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();

    // count(*) es bigint y pg lo entrega como string; un conteo de usuarios cabe en number.
    return Number(total);
  }

  findById(trx: Transaction<DB>, tenantId: string, userId: string): Promise<UserRow | undefined> {
    return trx
      .selectFrom('users')
      .select(USER_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('id', '=', userId)
      .executeTakeFirst();
  }

  /**
   * Bloquea la fila de la tienda hasta el commit. Pone en fila las ediciones
   * de usuarios de una misma tienda: la segunda espera a que la primera
   * termine, antes de tocar cualquier fila de users.
   *
   * Sin esto, dos dueños que se dan de baja mutuamente al mismo tiempo se
   * bloquearían entre sí: A bloquea su fila (lockActiveOwner) y espera la de
   * B para modificarla, mientras B tiene la suya y espera la de A (deadlock).
   *
   * FOR NO KEY UPDATE y no FOR UPDATE: el alta de un usuario inserta en users
   * con una llave foránea a tenants, y Postgres verifica esa llave con
   * FOR KEY SHARE sobre la fila de la tienda. FOR UPDATE chocaría con ese
   * bloqueo (las altas esperarían a las ediciones); NO KEY UPDATE no choca,
   * porque promete no cambiar la llave (el id) de la tienda.
   */
  async lockTenantForUserAdmin(trx: Transaction<DB>, tenantId: string): Promise<void> {
    await trx
      .selectFrom('tenants')
      .select('id')
      .where('id', '=', tenantId)
      .forNoKeyUpdate()
      .executeTakeFirstOrThrow();
  }

  /**
   * Como findById, pero bloquea la fila (FOR NO KEY UPDATE) hasta el commit:
   * el service lee el estado actual, decide (p. ej. si es el propio actor
   * o si de verdad cambia algo) y la modifica sin que otra transacción la
   * cambie en medio.
   * NO KEY UPDATE por lo mismo que en lockTenantForUserAdmin: no choca con
   * las llaves foráneas que apuntan al usuario (refresh_tokens, auth_events).
   */
  findByIdForUpdate(
    trx: Transaction<DB>,
    tenantId: string,
    userId: string,
  ): Promise<UserRow | undefined> {
    return trx
      .selectFrom('users')
      .select(USER_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('id', '=', userId)
      .forNoKeyUpdate()
      .executeTakeFirst();
  }

  /**
   * ¿El usuario es un dueño activo de esta tienda? Si lo es, deja su fila
   * bloqueada (FOR SHARE) hasta el commit.
   *
   * El token dice "owner", pero puede tener hasta 15 min: el dueño pudo ser
   * deshabilitado o degradado después de emitirlo. Y verificar no basta: el
   * bloqueo impide que otra transacción lo desactive o lo degrade entre esta
   * verificación y el commit (esa transacción tendría que esperar). Así, lo
   * que el service haga a continuación (p. ej. dar de alta a un usuario) lo
   * hace alguien que sigue siendo dueño activo durante toda la operación.
   */
  async lockActiveOwner(trx: Transaction<DB>, tenantId: string, userId: string): Promise<boolean> {
    const row = await trx
      .selectFrom('users')
      .select('id')
      .where('tenant_id', '=', tenantId)
      .where('id', '=', userId)
      .where('role', '=', 'owner')
      .where('status', '=', 'active')
      .forShare()
      .executeTakeFirst();
    return row !== undefined;
  }

  /**
   * Alta de un usuario; regresa la fila creada (id y defaults de la base,
   * como status y created_at, vienen del RETURNING).
   * Un correo repetido lanza la violación de users_email_uq: el service la
   * detecta con isUniqueViolation (database/pg-errors.ts).
   */
  insert(trx: Transaction<DB>, data: InsertUserData): Promise<UserRow> {
    return trx
      .insertInto('users')
      .values({
        tenant_id: data.tenantId,
        email: data.email,
        display_name: data.displayName,
        password_hash: data.passwordHash,
        role: data.role,
      })
      .returning(USER_COLUMNS)
      .executeTakeFirstOrThrow();
  }

  /**
   * Modifica los campos presentes en `changes` y regresa la fila resultante.
   * Campo por campo y no `.set(changes)`: así solo se escriben columnas
   * conocidas, con su nombre en la base, y Kysely omite las que vienen
   * undefined. El service garantiza que al menos uno venga.
   */
  async update(
    trx: Transaction<DB>,
    tenantId: string,
    userId: string,
    changes: UserChanges,
  ): Promise<UserRow> {
    const row = await trx
      .updateTable('users')
      .set({
        display_name: changes.displayName,
        role: changes.role,
        status: changes.status,
      })
      .where('tenant_id', '=', tenantId)
      .where('id', '=', userId)
      .returning(USER_COLUMNS)
      .executeTakeFirst();

    // El service ya leyó la fila con findByIdForUpdate: 0 filas es un error
    // de programación (otra tienda, o RLS ocultó la fila), no un 404.
    if (!row) {
      throw new Error(`update no actualizó al usuario ${userId}.`);
    }
    return row;
  }
}
