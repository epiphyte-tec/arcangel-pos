import type { Database } from '../database/database';
import { AccountLockedError, InvalidCredentialsError } from './auth.errors';
import type { AuthRepository, UserForLogin } from './auth.repository';
import { AuthService } from './auth.service';
import type { PasswordHasher } from './password-hasher.service';
import type { TokenService } from './token.service';

const TENANT_ID = '0193a1b2-0000-7000-8000-0000000000aa';
const USER_ID = '0193a1b2-0000-7000-8000-000000000001';
const DECOY_HASH = 'hash-senuelo';
const REAL_HASH = 'hash-real';

const input = {
  email: 'dueno@tienda-ejemplo.mx',
  password: 'contraseña-de-ejemplo',
  deviceName: 'Caja tianguis',
  ipAddress: '203.0.113.10',
  userAgent: 'jest',
};

function buildUser(overrides: Partial<UserForLogin> = {}): UserForLogin {
  return {
    id: USER_ID,
    tenant_id: TENANT_ID,
    display_name: 'Dueño de ejemplo',
    password_hash: REAL_HASH,
    role: 'owner',
    status: 'active',
    locked_until: null,
    tenant_status: 'active',
    ...overrides,
  };
}

/**
 * Base falsa. withAuthLookup y withTenant hacen:
 *   db.transaction().execute(async (trx) => { await sql`set_config…`.execute(trx); … })
 * - transaction().execute(fn) llama a fn con el trx falso, sin BEGIN ni COMMIT.
 * - El trx solo implementa lo que Kysely usa para ejecutar SQL crudo:
 *   getExecutor() con transformQuery, compileQuery y executeQuery.
 * Las consultas reales las hace el repositorio, que también es falso.
 */
function buildFakeDb() {
  const executeQuery = jest.fn().mockResolvedValue({ rows: [] });
  const trx = {
    getExecutor: () => ({
      transformQuery: (node: unknown) => node,
      compileQuery: () => ({ sql: '', parameters: [], query: {} }),
      executeQuery,
    }),
  };
  const db = {
    transaction: () => ({
      execute: (fn: (t: typeof trx) => Promise<unknown>) => fn(trx),
    }),
  };
  return { db: db as unknown as Database, trx, executeQuery };
}

describe('AuthService.login', () => {
  let repository: jest.Mocked<
    Pick<
      AuthRepository,
      | 'findUserForLogin'
      | 'registerFailedAttempt'
      | 'registerSuccessfulLogin'
      | 'insertRefreshToken'
      | 'insertAuthEvent'
    >
  >;
  let hasher: jest.Mocked<Pick<PasswordHasher, 'hash' | 'verify'>>;
  let tokens: jest.Mocked<
    Pick<TokenService, 'createRefreshToken' | 'issueAccessToken'>
  >;
  let fakeDb: ReturnType<typeof buildFakeDb>;
  let service: AuthService;

  /** Tipos de evento registrados, en orden. */
  const eventTypes = () =>
    repository.insertAuthEvent.mock.calls.map(([, data]) => data.type);

  beforeEach(async () => {
    repository = {
      findUserForLogin: jest.fn(),
      registerFailedAttempt: jest.fn(),
      registerSuccessfulLogin: jest.fn().mockResolvedValue(true),
      insertRefreshToken: jest.fn().mockResolvedValue(undefined),
      insertAuthEvent: jest.fn().mockResolvedValue(undefined),
    };
    hasher = {
      hash: jest.fn().mockResolvedValue(DECOY_HASH),
      verify: jest.fn(),
    };
    tokens = {
      createRefreshToken: jest.fn().mockReturnValue({
        token: 'refresh-token-ficticio',
        tokenHash: 'a'.repeat(64),
        expiresAt: new Date('2026-12-18T00:00:00Z'),
      }),
      issueAccessToken: jest
        .fn()
        .mockResolvedValue({ token: 'access-token-ficticio', expiresIn: 900 }),
    };
    fakeDb = buildFakeDb();

    service = new AuthService(
      fakeDb.db,
      repository as unknown as AuthRepository,
      hasher as unknown as PasswordHasher,
      tokens as unknown as TokenService,
    );
    await service.onModuleInit(); // calcula el señuelo con hasher.hash
  });

  it('correo inexistente: verifica contra el señuelo y lanza InvalidCredentialsError', async () => {
    repository.findUserForLogin.mockResolvedValue(undefined);
    hasher.verify.mockResolvedValue(false);

    await expect(service.login(input)).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );

    expect(hasher.verify).toHaveBeenCalledWith(DECOY_HASH, input.password);
    expect(repository.insertAuthEvent).toHaveBeenCalledWith(
      fakeDb.db, // sin transacción: no hay tenant
      expect.objectContaining({
        tenantId: null,
        userId: null,
        type: 'login_failed',
      }),
    );
  });

  it('cuenta bloqueada: lanza AccountLockedError sin verificar ni sumar intento', async () => {
    const lockedUntil = new Date(Date.now() + 10 * 60_000);
    repository.findUserForLogin.mockResolvedValue(buildUser({ locked_until: lockedUntil }));

    const error = await service.login(input).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AccountLockedError);
    expect((error as AccountLockedError).lockedUntil).toEqual(lockedUntil);
    expect(hasher.verify).not.toHaveBeenCalled();
    expect(repository.registerFailedAttempt).not.toHaveBeenCalled();
    expect(eventTypes()).toEqual(['login_failed']);
  });

  it('quinto intento fallido: registra account_locked y lanza AccountLockedError', async () => {
    const lockedUntil = new Date(Date.now() + 15 * 60_000);
    repository.findUserForLogin.mockResolvedValue(buildUser());
    hasher.verify.mockResolvedValue(false);
    repository.registerFailedAttempt.mockResolvedValue({ lockedUntil });

    await expect(service.login(input)).rejects.toBeInstanceOf(AccountLockedError);

    expect(repository.registerFailedAttempt).toHaveBeenCalledWith(
      fakeDb.trx,
      USER_ID,
      { maxAttempts: 5, lockMinutes: 15 },
    );
    expect(eventTypes()).toEqual(['login_failed', 'account_locked']);
  });

  it('usuario deshabilitado con contraseña correcta: sí verifica y lanza InvalidCredentialsError', async () => {
    repository.findUserForLogin.mockResolvedValue(buildUser({ status: 'disabled' }));
    hasher.verify.mockResolvedValue(true);

    await expect(service.login(input)).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );

    expect(hasher.verify).toHaveBeenCalledWith(REAL_HASH, input.password);
    expect(repository.registerFailedAttempt).not.toHaveBeenCalled();
    expect(repository.insertRefreshToken).not.toHaveBeenCalled();
    expect(eventTypes()).toEqual(['login_failed']);
  });

  it('contraseña correcta, pero la cambiaron o lo dieron de baja en ese instante: InvalidCredentialsError sin sesión', async () => {
    repository.findUserForLogin.mockResolvedValue(buildUser());
    hasher.verify.mockResolvedValue(true);
    // El UPDATE no encontró la fila con ese hash y status 'active'.
    repository.registerSuccessfulLogin.mockResolvedValue(false);

    await expect(service.login(input)).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );

    expect(repository.registerSuccessfulLogin).toHaveBeenCalledWith(
      fakeDb.trx,
      USER_ID,
      REAL_HASH,
    );
    expect(eventTypes()).toEqual(['login_failed']);
    expect(repository.insertRefreshToken).not.toHaveBeenCalled();
    expect(tokens.issueAccessToken).not.toHaveBeenCalled();
  });

  it('éxito: inserta el refresh token con un familyId nuevo y regresa los tokens', async () => {
    repository.findUserForLogin.mockResolvedValue(buildUser());
    hasher.verify.mockResolvedValue(true);

    const result = await service.login(input);

    // Con el hash que se verificó con Argon2: el UPDATE lo exige en el WHERE.
    expect(repository.registerSuccessfulLogin).toHaveBeenCalledWith(
      fakeDb.trx,
      USER_ID,
      REAL_HASH,
    );
    expect(repository.insertRefreshToken).toHaveBeenCalledWith(fakeDb.trx, {
      tenantId: TENANT_ID,
      userId: USER_ID,
      tokenHash: 'a'.repeat(64), // se guarda el hash, nunca el token
      familyId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      ),
      deviceName: input.deviceName,
      expiresAt: new Date('2026-12-18T00:00:00Z'),
    });
    expect(eventTypes()).toEqual(['login_succeeded']);
    expect(result).toEqual({
      accessToken: 'access-token-ficticio',
      expiresIn: 900,
      refreshToken: 'refresh-token-ficticio',
      user: {
        id: USER_ID,
        displayName: 'Dueño de ejemplo',
        role: 'owner',
        tenantId: TENANT_ID,
      },
    });
  });

  it('dos logins: cada uno tiene su propia familia, y el sid del JWT es esa familia', async () => {
    // Regresión: familyId estaba a nivel de módulo y todos los logins del
    // proceso compartían la misma familia (y el mismo sid).
    repository.findUserForLogin.mockResolvedValue(buildUser());
    hasher.verify.mockResolvedValue(true);

    await service.login(input);
    await service.login(input);

    const familyIds = repository.insertRefreshToken.mock.calls.map(
      ([, data]) => data.familyId,
    );
    const sessionIds = tokens.issueAccessToken.mock.calls.map(
      ([claims]) => claims.sessionId,
    );

    expect(familyIds).toHaveLength(2);
    expect(familyIds[0]).not.toBe(familyIds[1]);
    // Login por login: el sid del access token es la familia que se guardó.
    expect(sessionIds).toEqual(familyIds);
  });
});
