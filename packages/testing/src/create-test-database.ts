import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';

/**
 * Kysely contra la base de prueba, igual que DatabaseModule pero sin Nest.
 * `max` controla el tamaño del pool: las pruebas de concurrencia necesitan
 * varias conexiones a la vez (una por transacción simultánea).
 * Quien la crea la cierra con `await db.destroy()` en afterAll.
 *
 * `DB` es el tipo de la base de cada servicio (db.types.ts); la conexión
 * debe usar el rol del servicio, nunca `postgres` (un superusuario se salta
 * RLS).
 */
export function createTestDatabase<DB>(connectionString: string, max = 10): Kysely<DB> {
  return new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: new Pool({
        connectionString,
        max,
        // Si una prueba falla con una transacción detenida a la mitad (p. ej.
        // esperando una compuerta que nunca se abre), Postgres cierra esa
        // sesión a los 10 s y suelta sus bloqueos. Sin esto, la conexión
        // quedaría "idle in transaction" para siempre, las demás pruebas
        // esperarían sus bloqueos y Jest se quedaría colgado.
        idle_in_transaction_session_timeout: 10_000,
      }),
    }),
  });
}
