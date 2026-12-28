import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@arcangel/auth';
import { createGate, waitForBlockedQuery, type Gate } from '@arcangel/testing';
import type { Transaction } from 'kysely';
import { InvalidCredentialsError } from '../../src/auth/auth.errors';
import { AuthRepository, type InsertRefreshTokenData } from '../../src/auth/auth.repository';
import { PasswordHasher } from '../../src/auth/password-hasher.service';
import type { Database } from '../../src/database/database';
import type { DB } from '../../src/database/db.types';
import {
  countLiveSessions,
  createServices,
  createTestDb,
  createTestTenant,
  type TestServices,
} from './support/harness';

/**
 * Carreras entre sesiones y revocaciones, contra un Postgres real.
 *
 * Cada caso detiene una operación en un punto exacto con dos compuertas:
 * `reached` (la operación llegó al punto) y `release` (la prueba la deja
 * seguir). Las subclases llaman al método real (`super`) y solo agregan la
 * espera: el SQL y las reglas son los de producción.
 *
 * La compuerta `release` se abre SIEMPRE en un finally: si una aserción falla
 * a la mitad, la operación detenida termina igual, suelta sus bloqueos y no
 * deja a Jest esperando (además del idle_in_transaction_session_timeout del
 * pool, que es la última red).
 */

/** PasswordHasher real que se detiene DESPUÉS de verificar la contraseña. */
class GatedPasswordHasher extends PasswordHasher {
  constructor(
    private readonly reached: Gate,
    private readonly release: Gate,
  ) {
    super();
  }

  override async verify(hash: string, password: string): Promise<boolean> {
    const ok = await super.verify(hash, password);
    this.reached.open();
    await this.release.opened;
    return ok;
  }
}

/**
 * AuthRepository real que se detiene DESPUÉS de insertar el refresh token
 * nuevo, dentro de la transacción del refresh y antes de su commit: la fila
 * del usuario sigue bloqueada (FOR SHARE) y el token nuevo aún no es visible
 * para otras transacciones.
 */
class GatedAuthRepository extends AuthRepository {
  constructor(
    private readonly reached: Gate,
    private readonly release: Gate,
  ) {
    super();
  }

  override async insertRefreshToken(
    trx: Transaction<DB>,
    data: InsertRefreshTokenData,
  ): Promise<void> {
    await super.insertRefreshToken(trx, data);
    this.reached.open();
    await this.release.opened;
  }
}

interface Scenario {
  services: TestServices;
  owner: AuthenticatedUser;
  seller: { id: string; email: string; password: string };
  tenantId: string;
}

type Operation = 'reset-password' | 'baja' | 'revoke-sessions';

describe('Sesiones frente a revocaciones simultáneas (Postgres real)', () => {
  // Argon2 de verdad en cada alta y login: más que los 5 s por defecto.
  jest.setTimeout(20_000);

  // Hasta tres conexiones a la vez: la operación detenida, la que compite y
  // la de waitForBlockedQuery. Algunas de sobra.
  let db: Database;

  beforeAll(() => {
    db = createTestDb(6);
  });

  afterAll(async () => {
    await db?.destroy();
  });

  /** Una tienda nueva con su dueño y un vendedor recién dado de alta. */
  async function createScenario(): Promise<Scenario> {
    const tenant = await createTestTenant(db);
    const services = await createServices(db);
    const owner: AuthenticatedUser = {
      userId: tenant.userId,
      tenantId: tenant.tenantId,
      role: 'owner',
      sessionId: randomUUID(),
    };
    const { user, temporaryPassword } = await services.users.createUser({
      actor: owner,
      email: `vendedor-${randomUUID()}@arcangel.test`,
      displayName: 'Vendedor de prueba',
      role: 'seller',
      ipAddress: null,
      userAgent: null,
    });
    return {
      services,
      owner,
      seller: { id: user.id, email: user.email, password: temporaryPassword },
      tenantId: tenant.tenantId,
    };
  }

  /** La operación del dueño sobre el vendedor, con los servicios normales. */
  function runOperation(operation: Operation, s: Scenario): Promise<unknown> {
    const input = { actor: s.owner, userId: s.seller.id, ipAddress: null, userAgent: null };
    switch (operation) {
      case 'reset-password':
        return s.services.users.resetPassword(input);
      case 'baja':
        return s.services.users.updateUser({ ...input, changes: { status: 'disabled' } });
      case 'revoke-sessions':
        return s.services.users.revokeSessions(input);
    }
  }

  function loginSeller(services: TestServices, s: Scenario, deviceName: string | null = null) {
    return services.auth.login({
      email: s.seller.email,
      password: s.seller.password,
      deviceName,
      ipAddress: null,
      userAgent: null,
    });
  }

  it.each<[number, Operation]>([
    [1, 'reset-password'],
    [2, 'baja'],
  ])(
    '%i. login con la contraseña ya verificada, detenido; %s se completa en medio: 401 y 0 sesiones',
    async (_n, operation) => {
      const s = await createScenario();
      const reached = createGate();
      const release = createGate();
      const gated = await createServices(db, {
        passwordHasher: new GatedPasswordHasher(reached, release),
      });

      try {
        const login = loginSeller(gated, s);
        // Registrado ANTES de cualquier otra espera: si el login rechazara
        // mientras esperamos la operación, no sería un unhandled rejection.
        const loginRejected = expect(login).rejects.toBeInstanceOf(InvalidCredentialsError);

        // El login ya verificó la contraseña con Argon2 (fuera de toda
        // transacción) y está por abrir la de escritura.
        await reached.opened;

        // La operación termina completa: no hay bloqueos que la detengan.
        await runOperation(operation, s);

        release.open();
        // registerSuccessfulLogin exige el hash verificado y status 'active'
        // en el WHERE: afecta 0 filas y el login no crea la sesión.
        await loginRejected;
      } finally {
        release.open();
      }

      expect(await countLiveSessions(db, s.tenantId, s.seller.id)).toBe(0);
    },
  );

  it.each<[number, Operation]>([
    [3, 'reset-password'],
    [4, 'baja'],
    [5, 'revoke-sessions'],
  ])(
    '%i. refresh detenido después de insertar el token nuevo (sin commit); %s espera y lo revoca: 0 sesiones',
    async (_n, operation) => {
      const s = await createScenario();
      const { refreshToken } = await loginSeller(s.services, s);

      const reached = createGate();
      const release = createGate();
      const gated = await createServices(db, {
        authRepository: new GatedAuthRepository(reached, release),
      });

      try {
        const refresh = gated.sessions.refresh({ refreshToken, ipAddress: null, userAgent: null });
        // El refresh tiene la fila del usuario con FOR SHARE y un token nuevo
        // todavía sin commit.
        await reached.opened;

        // La operación intenta bloquear al vendedor (findByIdForUpdate, FOR
        // NO KEY UPDATE) y tiene que esperar al refresh.
        // .then(ok, error) se registra ya: si la operación rechazara mientras
        // esperamos el bloqueo, no sería un unhandled rejection.
        const opOutcome = runOperation(operation, s).then(
          () => 'ok',
          (error: unknown) => error,
        );
        await waitForBlockedQuery(db);

        release.open();
        // El refresh termina bien: hizo commit antes que la operación.
        await expect(refresh).resolves.toMatchObject({ refreshToken: expect.any(String) });
        // La operación sigue después de ese commit y su UPDATE de
        // refresh_tokens ya ve el token nuevo: también lo revoca.
        expect(await opOutcome).toBe('ok');
      } finally {
        release.open();
      }

      expect(await countLiveSessions(db, s.tenantId, s.seller.id)).toBe(0);
    },
  );

  it('6. dos dispositivos del mismo usuario renuevan a la vez: el segundo no espera al primero', async () => {
    // Esto justifica FOR SHARE y no FOR UPDATE en lockUserForSession: dos
    // bloqueos compartidos no chocan entre sí. Con FOR UPDATE, el teléfono
    // esperaría a que la tableta terminara su refresh (o hasta que el pool
    // se agotara), aunque ninguno de los dos revoca nada.
    const s = await createScenario();
    const deviceA = await loginSeller(s.services, s, 'tableta');
    const deviceB = await loginSeller(s.services, s, 'teléfono');
    expect(await countLiveSessions(db, s.tenantId, s.seller.id)).toBe(2);

    const reached = createGate();
    const release = createGate();
    const gated = await createServices(db, {
      authRepository: new GatedAuthRepository(reached, release),
    });

    let timer: NodeJS.Timeout | undefined;
    try {
      const refreshA = gated.sessions.refresh({
        refreshToken: deviceA.refreshToken,
        ipAddress: null,
        userAgent: null,
      });
      const refreshADone = expect(refreshA).resolves.toMatchObject({
        refreshToken: expect.any(String),
      });
      // A tiene la fila del usuario con FOR SHARE, sin commit.
      await reached.opened;

      // B con los servicios normales: debe terminar mientras A sigue detenido.
      const refreshB = s.services.sessions.refresh({
        refreshToken: deviceB.refreshToken,
        ipAddress: null,
        userAgent: null,
      });
      const tooSlow = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('El refresh de B esperó al de A: ¿FOR UPDATE en vez de FOR SHARE?')),
          3_000,
        );
      });
      await expect(Promise.race([refreshB, tooSlow])).resolves.toMatchObject({
        refreshToken: expect.any(String),
      });

      release.open();
      await refreshADone;
    } finally {
      clearTimeout(timer);
      release.open();
    }

    // Cada dispositivo rotó su token: el anterior quedó usado y el nuevo vivo.
    expect(await countLiveSessions(db, s.tenantId, s.seller.id)).toBe(2);
  });
});
