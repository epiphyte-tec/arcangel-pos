import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@arcangel/auth';
import { OutboxRepository, withTenant } from '@arcangel/database';
import { createGate, waitForBlockedQuery, type Gate } from '@arcangel/testing';
import type { Transaction } from 'kysely';
import type { Database } from '../../src/database/database';
import type { DB } from '../../src/database/db.types';
import {
  ActorNotActiveOwnerError,
  CannotModifySelfError,
  EmailUnavailableError,
} from '../../src/users/users.errors';
import {
  UsersRepository,
  type UserChanges,
  type UserRow,
} from '../../src/users/users.repository';
import {
  createServices,
  createTestDb,
  createTestTenant,
  type TestServices,
} from './support/harness';

/**
 * Administración de usuarios contra un Postgres real: dueños que compiten,
 * ids en mayúsculas, unicidad oculta por RLS y atomicidad de la transacción.
 *
 * Mismas reglas que session-revocation.int-spec.ts: las subclases llaman al
 * método real (`super`) y solo agregan la espera, y la compuerta `release` se
 * abre SIEMPRE en un finally.
 */

/**
 * UsersRepository real que se detiene DESPUÉS del UPDATE, dentro de la
 * transacción y antes del commit: la fila editada queda bloqueada
 * (FOR NO KEY UPDATE) con el cambio aún invisible para los demás.
 */
class GatedUsersRepository extends UsersRepository {
  constructor(
    private readonly reached: Gate,
    private readonly release: Gate,
  ) {
    super();
  }

  override async update(
    trx: Transaction<DB>,
    tenantId: string,
    userId: string,
    changes: UserChanges,
  ): Promise<UserRow> {
    const row = await super.update(trx, tenantId, userId, changes);
    this.reached.open();
    await this.release.opened;
    return row;
  }
}

/**
 * Outbox que siempre falla: simula que el INSERT del evento truena.
 * Sin parámetros: insertEvent es genérico (<DB extends OutboxDatabase>), y una
 * firma con Transaction<DB> de Identidad ya no sería compatible con la del
 * padre. Una función con menos parámetros sí lo es, y aquí no se usan.
 */
class FailingOutboxRepository extends OutboxRepository {
  override insertEvent(): Promise<void> {
    return Promise.reject(new Error('El outbox falló (simulado).'));
  }
}

interface Scenario {
  services: TestServices;
  tenantId: string;
  ownerA: AuthenticatedUser;
  ownerB: AuthenticatedUser;
}

function actor(tenantId: string, userId: string): AuthenticatedUser {
  return { userId, tenantId, role: 'owner', sessionId: randomUUID() };
}

function disable(services: TestServices, by: AuthenticatedUser, userId: string) {
  return services.users.updateUser({
    actor: by,
    userId,
    changes: { status: 'disabled' },
    ipAddress: null,
    userAgent: null,
  });
}

describe('Administración de usuarios (Postgres real)', () => {
  // Argon2 de verdad en cada alta: más que los 5 s por defecto.
  jest.setTimeout(30_000);

  // Hasta tres conexiones a la vez: dos transacciones que compiten y la de
  // waitForBlockedQuery.
  let db: Database;

  beforeAll(() => {
    db = createTestDb(6);
  });

  afterAll(async () => {
    await db?.destroy();
  });

  /** Una tienda nueva con dos dueños activos: A (el del alta) y B. */
  async function createScenario(): Promise<Scenario> {
    const tenant = await createTestTenant(db);
    const services = await createServices(db);
    const ownerA = actor(tenant.tenantId, tenant.userId);
    const { user } = await services.users.createUser({
      actor: ownerA,
      email: `dueno-b-${randomUUID()}@arcangel.test`,
      displayName: 'Dueño B',
      role: 'owner',
      ipAddress: null,
      userAgent: null,
    });
    return { services, tenantId: tenant.tenantId, ownerA, ownerB: actor(tenant.tenantId, user.id) };
  }

  /** Dueños activos de la tienda, leídos como lo haría la aplicación. */
  async function countActiveOwners(tenantId: string): Promise<number> {
    const { total } = await withTenant(db, tenantId, (trx) =>
      trx
        .selectFrom('users')
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .where('tenant_id', '=', tenantId)
        .where('role', '=', 'owner')
        .where('status', '=', 'active')
        .executeTakeFirstOrThrow(),
    );
    return Number(total);
  }

  it('1. diez veces: A y B se dan de baja mutuamente al mismo tiempo; uno gana, el otro recibe ActorNotActiveOwnerError', async () => {
    for (let round = 1; round <= 10; round++) {
      const s = await createScenario();

      // Sin compuertas: la carrera es real. lockTenantForUserAdmin pone en
      // fila a las dos; sin él, cada una bloquearía su propia fila
      // (lockActiveOwner) y esperaría la del otro: deadlock (40P01).
      const results = await Promise.allSettled([
        disable(s.services, s.ownerA, s.ownerB.userId),
        disable(s.services, s.ownerB, s.ownerA.userId),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect({ round, fulfilled: fulfilled.length, rejected: rejected.length }).toEqual({
        round,
        fulfilled: 1,
        rejected: 1,
      });
      // ActorNotActiveOwnerError y no un error de Postgres (40P01 deadlock):
      // el perdedor esperó su turno y encontró que ya no era dueño activo.
      expect(rejected[0].reason).toBeInstanceOf(ActorNotActiveOwnerError);
      expect(await countActiveOwners(s.tenantId)).toBe(1);
    }
  });

  it('2. con la baja de B detenida después de su UPDATE, B intenta crear otro dueño: espera y recibe ActorNotActiveOwnerError', async () => {
    const s = await createScenario();
    const reached = createGate();
    const release = createGate();
    const gated = await createServices(db, {
      usersRepository: new GatedUsersRepository(reached, release),
    });

    try {
      // A da de baja a B; se detiene con la fila de B ya modificada, sin commit.
      const baja = disable(gated, s.ownerA, s.ownerB.userId);
      const bajaOutcome = baja.then(
        () => 'ok',
        (error: unknown) => error,
      );
      await reached.opened;

      // B, con su token todavía válido, intenta crear otro dueño.
      // lockActiveOwner (FOR SHARE sobre la fila de B) choca con el
      // FOR NO KEY UPDATE de la baja: tiene que esperar.
      const alta = s.services.users.createUser({
        actor: s.ownerB,
        email: `dueno-c-${randomUUID()}@arcangel.test`,
        displayName: 'Dueño C',
        role: 'owner',
        ipAddress: null,
        userAgent: null,
      });
      // Registrado ANTES de esperar el bloqueo: no habrá unhandled rejection.
      const altaRejected = expect(alta).rejects.toBeInstanceOf(ActorNotActiveOwnerError);
      await waitForBlockedQuery(db);

      release.open();
      expect(await bajaOutcome).toBe('ok');
      // Tras el commit de la baja, Postgres vuelve a evaluar el WHERE de
      // lockActiveOwner sobre la versión nueva de la fila: status ya no es
      // 'active', no hay fila y el alta se rechaza. Sin el FOR SHARE, B
      // habría leído la versión vieja y creado un dueño nuevo.
      await altaRejected;
    } finally {
      release.open();
    }

    expect(await countActiveOwners(s.tenantId)).toBe(1);
  });

  it("3. A envía su propio id en MAYÚSCULAS con status 'disabled': CannotModifySelfError y siguen 2 dueños", async () => {
    const s = await createScenario();
    const upperId = s.ownerA.userId.toUpperCase();
    // Sin letras en el id, toUpperCase no cambiaría nada y la prueba no
    // probaría lo que dice.
    expect(upperId).not.toBe(s.ownerA.userId);

    // Postgres encuentra la fila con el id en mayúsculas (uuid no distingue);
    // la regla compara con el id que regresó la base.
    await expect(disable(s.services, s.ownerA, upperId)).rejects.toBeInstanceOf(
      CannotModifySelfError,
    );

    expect(await countActiveOwners(s.tenantId)).toBe(2);
  });

  it('4. alta con el correo del dueño de OTRA tienda: EmailUnavailableError, aunque RLS oculte ese usuario', async () => {
    const s = await createScenario();
    const other = await createTestTenant(db);

    // Desde la tienda de A, el dueño de la otra tienda no existe (RLS). Por
    // eso no se busca antes de insertar: la búsqueda diría "libre". El
    // índice único de users.email abarca todas las tiendas y el INSERT
    // falla con 23505, que el service traduce.
    await expect(
      s.services.users.createUser({
        actor: s.ownerA,
        email: other.email,
        displayName: 'Correo ajeno',
        role: 'seller',
        ipAddress: null,
        userAgent: null,
      }),
    ).rejects.toBeInstanceOf(EmailUnavailableError);
  });

  it("5. atomicidad: si el outbox falla, el alta se deshace completa (ni el usuario ni su 'user_created')", async () => {
    const s = await createScenario();
    const failing = await createServices(db, { outbox: new FailingOutboxRepository() });
    const email = `atomico-${randomUUID()}@arcangel.test`;

    const userCreatedByA = () =>
      withTenant(db, s.tenantId, (trx) =>
        trx
          .selectFrom('auth_events')
          .select('id')
          .where('tenant_id', '=', s.tenantId)
          .where('type', '=', 'user_created')
          .where('actor_user_id', '=', s.ownerA.userId)
          .execute(),
      );
    // createScenario ya registró un user_created de A (el alta de B).
    const eventsBefore = (await userCreatedByA()).length;

    await expect(
      failing.users.createUser({
        actor: s.ownerA,
        email,
        displayName: 'Nunca existió',
        role: 'seller',
        ipAddress: null,
        userAgent: null,
      }),
    ).rejects.toThrow('El outbox falló (simulado).');

    // El INSERT del usuario y el de la bitácora ocurrieron ANTES del outbox,
    // en la misma transacción: el rollback se los llevó.
    const users = await withTenant(db, s.tenantId, (trx) =>
      trx
        .selectFrom('users')
        .select('id')
        .where('tenant_id', '=', s.tenantId)
        .where('email', '=', email)
        .execute(),
    );
    expect(users).toEqual([]);
    expect(await userCreatedByA()).toHaveLength(eventsBefore);
  });
});
