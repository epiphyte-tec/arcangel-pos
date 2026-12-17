import { sql, type Kysely, type Transaction } from 'kysely';

// Formato UUID canónico (8-4-4-4-12 hex), sin exigir versión.
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ejecuta `work` dentro de una transacción con `app.tenant_id` fijado,
 * para que las políticas de RLS filtren por el tenant del JWT (ADR-0002).
 *
 * Genérica en DB: cada servicio la llama con su propio Kysely<DB> y recibe
 * un Transaction<DB> con sus tablas.
 */
export async function withTenant<DB, T>(
  db: Kysely<DB>,
  tenantId: string,
  work: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  // Se valida antes de abrir la transacción: un valor inválido no llega a
  // tomar una conexión del pool.
  if (!UUID_REGEX.test(tenantId)) {
    throw new Error('tenantId inválido: se esperaba un UUID.');
  }

  return db.transaction().execute(async (trx) => {
    // El tercer parámetro `true` (is_local) limita el valor a ESTA transacción:
    // al hacer COMMIT o ROLLBACK, Postgres lo descarta. Con `false` quedaría fijado
    // en la sesión, y como el pool reutiliza conexiones, la siguiente petición que
    // tomara esta conexión heredaría el tenant anterior y vería sus datos.
    await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);

    return work(trx);
  });
}
