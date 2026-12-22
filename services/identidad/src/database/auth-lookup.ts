import { sql, type Kysely, type Transaction } from 'kysely';
import type { DB } from './db.types';

/**
 * Ejecuta `work` en una transacción con `app.auth_lookup = 'on'`.
 *
 * Es la única excepción a RLS, documentada en el ADR-0002: en el login
 * (búsqueda por correo) y en el refresh (búsqueda por hash del token) todavía
 * no se conoce el tenant, así que no se puede usar `withTenant`.
 *
 * Qué permite y qué no (políticas `auth_lookup` de la migración enable_rls):
 * - Solo LEER `tenants`, `users` y `refresh_tokens` sin tenant: las políticas
 *   son `FOR SELECT`.
 * - Cualquier escritura sigue exigiendo `app.tenant_id`. Excepto auth_events, este acepta un INSERT 
 *   con tenant nulo.  Un INSERT falla por el
 *   WITH CHECK de `tenant_isolation`; un UPDATE o DELETE no ve ninguna fila y
 *   afecta 0 filas sin error. Para escribir, abre después una transacción con
 *   `withTenant` usando el tenant que encontraste aquí.
 *
 * Úsala solo para buscar, y solo en estos casos:
 * - login, refresh y logout: llega un correo o un refresh token, todavía sin
 *   tienda.
 * - el CLI `reset-password` (RecoveryService): la llave de emergencia busca
 *   al dueño por correo, sin conocer su tienda. No hay token del que sacar
 *   el tenant, porque justo es quien no puede iniciar sesión.
 */
export async function withAuthLookup<T>(
  db: Kysely<DB>,
  work: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    // El `true` (is_local) limita el modo a ESTA transacción: Postgres lo
    // descarta en el COMMIT o ROLLBACK. Con `false` quedaría activo en la
    // conexión, y la siguiente petición que la tomara del pool podría leer
    // usuarios y tokens de todas las tiendas.
    await sql`select set_config('app.auth_lookup', 'on', true)`.execute(trx);

    return work(trx);
  });
}
