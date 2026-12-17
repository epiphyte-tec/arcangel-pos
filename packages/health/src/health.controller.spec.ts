import { ServiceUnavailableException } from '@nestjs/common';
import {
  PostgresQueryCompiler,
  type CompiledQuery,
  type Kysely,
} from 'kysely';
import { HealthController } from './health.controller';

/**
 * Base falsa que ejecuta SQL crudo: compila con el compilador real de
 * Postgres de Kysely y delega la ejecución en `executeQuery`, que cada prueba
 * hace resolver o rechazar.
 */
function buildFakeDb(executeQuery: jest.Mock) {
  const compiler = new PostgresQueryCompiler();
  return {
    getExecutor: () => ({
      transformQuery: (node: unknown) => node,
      compileQuery: (...args: Parameters<PostgresQueryCompiler['compileQuery']>) =>
        compiler.compileQuery(...args),
      executeQuery,
    }),
  } as unknown as Kysely<unknown>;
}

describe('HealthController', () => {
  it('liveness: responde ok sin usar la base', () => {
    const getExecutor = jest.fn();
    const controller = new HealthController({ getExecutor } as unknown as Kysely<unknown>);

    expect(controller.check()).toEqual({ status: 'ok' });
    expect(getExecutor).not.toHaveBeenCalled();
  });

  it('readiness: responde ok si la base contesta select 1', async () => {
    const executeQuery = jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] });
    const controller = new HealthController(buildFakeDb(executeQuery));

    await expect(controller.ready()).resolves.toEqual({ status: 'ok', database: 'ok' });
    const [query] = executeQuery.mock.calls[0] as [CompiledQuery];
    expect(query.sql).toBe('select 1');
  });

  it('readiness: 503 si la base no responde, sin exponer el error original', async () => {
    const executeQuery = jest
      .fn()
      .mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432 user=productos'));
    const controller = new HealthController(buildFakeDb(executeQuery));

    const error = await controller.ready().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    const body = (error as ServiceUnavailableException).getResponse();
    expect(body).toEqual({ status: 'error', database: 'unreachable' });
    expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
  });
});
