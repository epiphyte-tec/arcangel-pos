import { type Kysely, sql } from 'kysely';

const BLOCKED_POLL_MS = 25;
const BLOCKED_TIMEOUT_MS = 5_000;

/**
 * Espera a que alguna sesión de la base de prueba quede bloqueada esperando
 * un lock (pg_stat_activity.wait_event_type = 'Lock').
 *
 * Mejor que un sleep fijo:
 * - no adivina cuánto tarda: regresa en cuanto la otra transacción de verdad
 *   está esperando (unos ms en una máquina rápida, más en CI);
 * - prueba algo: si nadie llega a esperar, lanza un error claro en vez de
 *   seguir como si el bloqueo hubiera ocurrido. Ojo: solo dice que ALGUIEN
 *   espera, no en qué fila. En Identidad, por ejemplo, sin el FOR SHARE del
 *   refresh la operación también espera (en la fila del token viejo) y aun
 *   así deja viva la sesión nueva. Por eso cada caso comprueba además el
 *   resultado final.
 *
 * Necesita una conexión libre en el pool (las otras están ocupadas por las
 * transacciones bajo prueba). Solo ve las sesiones del mismo rol, y eso basta:
 * todas las de la prueba usan el rol del servicio.
 */
export async function waitForBlockedQuery<DB>(db: Kysely<DB>): Promise<void> {
  const deadline = Date.now() + BLOCKED_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const { rows } = await sql<{ waiting: number }>`
      select count(*)::int as waiting
      from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'
    `.execute(db);
    if (rows[0].waiting > 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, BLOCKED_POLL_MS));
  }
  throw new Error(
    `Ninguna consulta quedó esperando un bloqueo en ${BLOCKED_TIMEOUT_MS} ms: ` +
      'la transacción que debía bloquear no tomó el lock esperado.',
  );
}
