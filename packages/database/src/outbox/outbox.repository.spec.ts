import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
} from 'kysely';
import { OutboxRepository, type OutboxDatabase } from './outbox.repository';

/**
 * Sin base de datos: un Kysely con DummyDriver compila las consultas con el
 * dialecto de Postgres, pero no las ejecuta (regresa cero filas). La opción
 * `log` entrega cada consulta compilada: SQL y parámetros, tal como llegarían
 * a node-postgres.
 *
 * Qué prueba y qué no: el SQL que se genera y cómo viaja el payload. Que el
 * INSERT funcione contra la tabla real lo cubren las pruebas de integración
 * de cada servicio.
 */
function createCapturingDb() {
  const queries: CompiledQuery[] = [];
  const db = new Kysely<OutboxDatabase>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    log: (event) => {
      if (event.level === 'query') {
        queries.push(event.query);
      }
    },
  });
  return { db, queries };
}

describe('OutboxRepository.insertEvent', () => {
  const TENANT_ID = '0193a1b2-0000-7000-8000-0000000000aa';

  it('genera un solo INSERT con los parámetros en orden y el payload como string JSON', async () => {
    const { db, queries } = createCapturingDb();
    const repository = new OutboxRepository();
    const payload = { tenantId: TENANT_ID, tags: ['a', 'b'] };

    await db.transaction().execute((trx) =>
      repository.insertEvent(trx, { tenantId: TENANT_ID, eventType: 'TenantUpdated', payload }),
    );

    expect(queries).toHaveLength(1);
    const [query] = queries;
    expect(query.sql).toBe(
      'insert into "outbox" ("tenant_id", "event_type", "payload") values ($1, $2, $3)',
    );
    expect(query.parameters).toEqual([
      TENANT_ID,
      'TenantUpdated',
      '{"tenantId":"0193a1b2-0000-7000-8000-0000000000aa","tags":["a","b"]}',
    ]);

    // El payload viaja como string: si viajara el objeto, node-postgres
    // convertiría el arreglo `tags` en un arreglo de Postgres ({a,b}), no en
    // JSON. Con el string, Postgres lo convierte a jsonb sin ambigüedad.
    const payloadParam = query.parameters[2];
    expect(typeof payloadParam).toBe('string');
    expect(JSON.parse(payloadParam as string)).toEqual(payload);

    await db.destroy();
  });
});
