import { randomUUID } from 'node:crypto';
import { withTenant } from '@arcangel/database';
import { sql } from 'kysely';
import { withAuthLookup } from '../../src/database/auth-lookup';
import type { Database } from '../../src/database/database';
import { createTestDb, createTestTenant, type TestTenant } from './support/harness';

/**
 * Row-Level Security contra un Postgres real, sin mocks.
 *
 * Las consultas de estas pruebas NO filtran por tenant_id, a propósito. El
 * código de producción sí lo hace (defensa en profundidad); aquí se prueba la
 * otra capa: que RLS protege aunque alguien olvide ese filtro.
 *
 * createTestDb(1): una sola conexión en el pool. Todas las transacciones
 * pasan por la MISMA conexión, así que si un set_config se quedara pegado
 * (is_local = false), la siguiente consulta lo heredaría y el caso 4 fallaría.
 * Con varias conexiones, la fuga podría quedar en otra y pasar desapercibida.
 */
describe('RLS (Postgres real)', () => {
  let db: Database;
  let tenantA: TestTenant;
  let tenantB: TestTenant;

  beforeAll(async () => {
    db = createTestDb(1);
    tenantA = await createTestTenant(db);
    tenantB = await createTestTenant(db);
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it('1. el rol de la conexión no es superusuario ni tiene BYPASSRLS', async () => {
    // Esta prueba protege a todas las demás. Hay que probar con el mismo rol
    // que usa la aplicación: un superusuario o un rol con BYPASSRLS se salta
    // las políticas (aun con FORCE ROW LEVEL SECURITY), así que los casos de
    // aislamiento fallarían (verían filas de otras tiendas) y parecería que
    // RLS está roto. Si alguien cambia TEST_DATABASE_URL a `postgres`, este
    // caso falla primero y explica la causa real: el rol, no las políticas.
    const { rows } = await sql<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>`
      select rolname, rolsuper, rolbypassrls from pg_roles where rolname = current_user
    `.execute(db);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rolsuper: false, rolbypassrls: false });
  });

  it('2. sin tenant fijado, SELECT en users regresa 0 filas', async () => {
    // Hay al menos dos tiendas con su dueño en la base: si RLS no actuara,
    // esto regresaría filas.
    const rows = await db.selectFrom('users').select('id').execute();

    expect(rows).toEqual([]);
  });

  it('3. con withTenant de A, SELECT sin WHERE regresa solo al dueño de A', async () => {
    const rows = await withTenant(db, tenantA.tenantId, (trx) =>
      trx.selectFrom('users').select(['id', 'tenant_id']).execute(),
    );

    expect(rows).toEqual([{ id: tenantA.userId, tenant_id: tenantA.tenantId }]);
  });

  it('4. después de withTenant, la misma conexión vuelve a ver 0 filas', async () => {
    await withTenant(db, tenantA.tenantId, (trx) =>
      trx.selectFrom('users').select('id').execute(),
    );

    // Fuera de la transacción: set_config(..., true) se descartó en el COMMIT.
    // Con una sola conexión en el pool, esta consulta usa la misma conexión.
    const { rows: setting } = await sql<{ tenant: string | null }>`
      select current_setting('app.tenant_id', true) as tenant
    `.execute(db);
    const rows = await db.selectFrom('users').select('id').execute();

    // Tras un set_config local, Postgres deja la variable en '' (no null).
    expect(setting[0].tenant ?? '').toBe('');
    expect(rows).toEqual([]);
  });

  it('5. con el tenant de A, UPDATE sobre el usuario de B afecta 0 filas', async () => {
    const result = await withTenant(db, tenantA.tenantId, (trx) =>
      trx
        .updateTable('users')
        .set({ display_name: 'Intento desde A' })
        .where('id', '=', tenantB.userId)
        .executeTakeFirst(),
    );

    expect(result.numUpdatedRows).toBe(0n);

    // Y la fila de B sigue intacta (vista desde su propia tienda).
    const row = await withTenant(db, tenantB.tenantId, (trx) =>
      trx
        .selectFrom('users')
        .select('display_name')
        .where('id', '=', tenantB.userId)
        .executeTakeFirstOrThrow(),
    );
    expect(row.display_name).not.toBe('Intento desde A');
  });

  it('6. con el tenant de A, INSERT de un usuario con tenant_id de B falla con 42501', async () => {
    const insert = withTenant(db, tenantA.tenantId, (trx) =>
      trx
        .insertInto('users')
        .values({
          tenant_id: tenantB.tenantId,
          email: `intruso-${randomUUID()}@arcangel.test`,
          display_name: 'Intruso',
          // Cumple users_password_hash_argon2_ck: así el error solo puede
          // venir de RLS, no de un CHECK.
          password_hash: '$argon2id$no-es-un-hash-real',
          role: 'owner',
        })
        .execute(),
    );

    // 42501 = insufficient_privilege: "new row violates row-level security policy".
    await expect(insert).rejects.toMatchObject({ code: '42501' });
  });

  it('7. con withAuthLookup, SELECT ve a los usuarios de A y B, pero UPDATE afecta 0 filas', async () => {
    const { rows, result } = await withAuthLookup(db, async (trx) => {
      // El WHERE por id solo acota a las dos tiendas de esta prueba (la base
      // tiene las de otras pruebas); no es un filtro por tenant.
      const found = await trx
        .selectFrom('users')
        .select('id')
        .where('id', 'in', [tenantA.userId, tenantB.userId])
        .execute();
      const updated = await trx
        .updateTable('users')
        .set({ display_name: 'Intento desde auth_lookup' })
        .where('id', 'in', [tenantA.userId, tenantB.userId])
        .executeTakeFirst();
      return { rows: found, result: updated };
    });

    expect(rows.map((r) => r.id).sort()).toEqual([tenantA.userId, tenantB.userId].sort());
    // La política auth_lookup es FOR SELECT: escribir sigue exigiendo el tenant.
    expect(result.numUpdatedRows).toBe(0n);
  });

  it('8. auth_events es de solo INSERT: con el tenant de A, insertar funciona y DELETE lanza error', async () => {
    const inserted = await withTenant(db, tenantA.tenantId, (trx) =>
      trx
        .insertInto('auth_events')
        .values({
          tenant_id: tenantA.tenantId,
          user_id: tenantA.userId,
          type: 'login_succeeded',
          ip_address: null,
          user_agent: 'rls.int-spec',
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    expect(inserted.id).toEqual(expect.any(String));

    // Mismo tenant: RLS deja ver la fila, así que el DELETE llega al trigger
    // auth_events_append_only (BEFORE DELETE ... FOR EACH ROW), que lo
    // rechaza. Con otro tenant afectaría 0 filas sin error y no probaría
    // la regla de solo INSERT.
    const remove = withTenant(db, tenantA.tenantId, (trx) =>
      trx.deleteFrom('auth_events').where('id', '=', inserted.id).execute(),
    );
    // El mensaje de prevent_modification(): así no pasa por otro error.
    await expect(remove).rejects.toThrow(/solo INSERT/);

    // Y el evento sigue ahí.
    const still = await withTenant(db, tenantA.tenantId, (trx) =>
      trx.selectFrom('auth_events').select('id').where('id', '=', inserted.id).execute(),
    );
    expect(still).toHaveLength(1);
  });
});
