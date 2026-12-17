import {
  PostgresQueryCompiler,
  type CompiledQuery,
  type Kysely,
  type Transaction,
} from 'kysely';
import { withTenant } from './with-tenant';

const TENANT_ID = '0193a1b2-0000-7000-8000-0000000000aa';

/**
 * Base falsa. transaction().execute(fn) llama a fn con un trx que compila el
 * SQL crudo con el compilador REAL de Postgres de Kysely y registra lo que se
 * ejecuta, en orden, en `log`. Así se puede revisar el SQL exacto y su orden.
 */
function buildFakeDb() {
  const log: Array<string | CompiledQuery> = [];
  const compiler = new PostgresQueryCompiler();
  const trx = {
    getExecutor: () => ({
      transformQuery: (node: unknown) => node,
      compileQuery: (node: Parameters<PostgresQueryCompiler['compileQuery']>[0], queryId: Parameters<PostgresQueryCompiler['compileQuery']>[1]) =>
        compiler.compileQuery(node, queryId),
      executeQuery: async (query: CompiledQuery) => {
        log.push(query);
        return { rows: [] };
      },
    }),
  };
  const transaction = jest.fn(() => ({
    execute: (fn: (t: typeof trx) => Promise<unknown>) => fn(trx),
  }));
  const db = { transaction } as unknown as Kysely<unknown>;
  return { db, trx, log, transaction };
}

describe('withTenant', () => {
  it('UUID inválido: lanza sin abrir la transacción', async () => {
    const { db, transaction } = buildFakeDb();
    const work = jest.fn();

    await expect(
      withTenant(db, "x' or '1'='1", work),
    ).rejects.toThrow('tenantId inválido');

    expect(transaction).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });

  it('UUID válido: set_config antes que work, y regresa lo que regresa work', async () => {
    const { db, trx, log, transaction } = buildFakeDb();
    const work = jest.fn(async (t: Transaction<unknown>) => {
      log.push('work');
      expect(t).toBe(trx); // work recibe la misma transacción
      return 'resultado';
    });

    await expect(withTenant(db, TENANT_ID, work)).resolves.toBe('resultado');

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(log).toHaveLength(2);
    const [setConfig, second] = log as [CompiledQuery, string];
    // El tenant viaja como parámetro ($1), nunca concatenado; `true` va fijo.
    expect(setConfig.sql).toBe("select set_config('app.tenant_id', $1, true)");
    expect(setConfig.parameters).toEqual([TENANT_ID]);
    expect(second).toBe('work');
  });
});
