import { withTenant } from '@arcangel/database';
import type { AuthRepository, UserForLogin } from '../auth/auth.repository';
import type { PasswordHasher } from '../auth/password-hasher.service';
import { withAuthLookup } from '../database/auth-lookup';
import type { Database } from '../database/database';
import { UserNotFoundError } from '../users/users.errors';
import { RecoveryService } from './recovery.service';

/**
 * Igual que en password-change.service.spec.ts: no se imita Kysely, se
 * reemplazan nuestros helpers. withAuthLookup y withTenant llaman a `work`
 * con un trx falso distinto cada uno, para poder comprobar cuál se usó.
 *
 * jest.mock se eleva por encima de los imports: la fábrica solo puede usar
 * variables cuyo nombre empiece con `mock`, y se leen al llamarla.
 */
const mockLookupTrx = { fake: 'lookup-trx' };
const mockTrx = { fake: 'tenant-trx' };

jest.mock('@arcangel/database', () => ({
  ...jest.requireActual<typeof import('@arcangel/database')>('@arcangel/database'),
  withTenant: jest.fn(
    (_db: unknown, _tenantId: string, work: (trx: unknown) => Promise<unknown>) =>
      work(mockTrx),
  ),
}));

jest.mock('../database/auth-lookup', () => ({
  withAuthLookup: jest.fn((_db: unknown, work: (trx: unknown) => Promise<unknown>) =>
    work(mockLookupTrx),
  ),
}));

const withTenantMock = withTenant as jest.Mock;
const withAuthLookupMock = withAuthLookup as jest.Mock;

const TENANT_ID = '0193a1b2-0000-7000-8000-0000000000aa';
const USER_ID = '0193a1b2-0000-7000-8000-000000000001';
const EMAIL = 'dueno@tienda-ejemplo.mx';

const foundUser: UserForLogin = {
  id: USER_ID,
  tenant_id: TENANT_ID,
  display_name: 'Dueño de ejemplo',
  password_hash: '$argon2id$hash-anterior',
  role: 'owner',
  status: 'active',
  locked_until: null,
  tenant_status: 'active',
};

/** Hash falso, pero distinguible de la contraseña en claro. */
const fakeHash = (password: string) => `argon2-de(${password})`;

describe('RecoveryService.resetPasswordByEmail', () => {
  let repository: jest.Mocked<
    Pick<
      AuthRepository,
      'findUserForLogin' | 'updatePassword' | 'revokeAllUserSessions' | 'insertAuthEvent'
    >
  >;
  let hasher: jest.Mocked<Pick<PasswordHasher, 'hash'>>;
  let service: RecoveryService;

  beforeEach(() => {
    // Los mocks de módulo viven entre tests: se limpian sus llamadas.
    withTenantMock.mockClear();
    withAuthLookupMock.mockClear();

    repository = {
      findUserForLogin: jest.fn().mockResolvedValue(foundUser),
      updatePassword: jest.fn().mockResolvedValue(undefined),
      revokeAllUserSessions: jest.fn().mockResolvedValue(3),
      insertAuthEvent: jest.fn().mockResolvedValue(undefined),
    };
    hasher = { hash: jest.fn((password: string) => Promise.resolve(fakeHash(password))) };

    service = new RecoveryService(
      {} as Database, // los helpers están simulados: nunca usan la base
      repository as unknown as AuthRepository,
      hasher as unknown as PasswordHasher,
    );
  });

  it('1. éxito: updatePassword recibe el hash de la contraseña que se regresa; withTenant usa el tenant del usuario', async () => {
    const result = await service.resetPasswordByEmail(EMAIL);

    expect(result).toEqual({
      userId: USER_ID,
      email: EMAIL,
      role: 'owner',
      status: 'active',
      temporaryPassword: expect.any(String),
    });
    expect(hasher.hash).toHaveBeenCalledWith(result.temporaryPassword);
    expect(repository.updatePassword).toHaveBeenCalledWith(
      mockTrx,
      USER_ID,
      fakeHash(result.temporaryPassword),
    );
    expect(withTenantMock).toHaveBeenCalledTimes(1);
    expect(withTenantMock).toHaveBeenCalledWith(expect.anything(), TENANT_ID, expect.any(Function));
  });

  it('2. el correo se normaliza (trim y minúsculas) antes de buscar', async () => {
    const result = await service.resetPasswordByEmail('  Dueno@Tienda-Ejemplo.MX  ');

    // La búsqueda va en la transacción de auth_lookup, no en la del tenant.
    expect(repository.findUserForLogin).toHaveBeenCalledWith(mockLookupTrx, EMAIL);
    expect(result.email).toBe(EMAIL);
  });

  it('3. correo inexistente: UserNotFoundError, sin calcular el hash ni abrir withTenant', async () => {
    repository.findUserForLogin.mockResolvedValue(undefined);

    await expect(service.resetPasswordByEmail(EMAIL)).rejects.toBeInstanceOf(UserNotFoundError);

    expect(hasher.hash).not.toHaveBeenCalled();
    expect(withTenantMock).not.toHaveBeenCalled();
    expect(repository.updatePassword).not.toHaveBeenCalled();
    expect(repository.revokeAllUserSessions).not.toHaveBeenCalled();
    expect(repository.insertAuthEvent).not.toHaveBeenCalled();
  });

  it("4. orden: hash antes de withTenant; updatePassword antes que revokeAllUserSessions ('password_reset')", async () => {
    await service.resetPasswordByEmail(EMAIL);

    const [hashOrder] = hasher.hash.mock.invocationCallOrder;
    const [trxOrder] = withTenantMock.mock.invocationCallOrder;
    const [updateOrder] = repository.updatePassword.mock.invocationCallOrder;
    const [revokeOrder] = repository.revokeAllUserSessions.mock.invocationCallOrder;
    for (const order of [hashOrder, trxOrder, updateOrder, revokeOrder]) {
      expect(order).toBeDefined();
    }

    // Argon2 fuera de la transacción: no retiene una conexión del pool.
    expect(hashOrder).toBeLessThan(trxOrder);
    // Usuario primero, tokens después: el mismo orden que el refresh.
    expect(updateOrder).toBeLessThan(revokeOrder);
    expect(repository.revokeAllUserSessions).toHaveBeenCalledWith(
      mockTrx,
      USER_ID,
      'password_reset',
    );
  });

  it("5. el evento 'password_reset' no lleva actorUserId ni contiene la contraseña, el hash ni el correo", async () => {
    const { temporaryPassword } = await service.resetPasswordByEmail(EMAIL);

    expect(repository.insertAuthEvent).toHaveBeenCalledTimes(1);
    const [[trx, event]] = repository.insertAuthEvent.mock.calls;
    expect(trx).toBe(mockTrx);
    expect(event).toEqual({
      tenantId: TENANT_ID,
      userId: USER_ID,
      type: 'password_reset',
      ipAddress: null,
      userAgent: null,
    });
    // Ni siquiera la llave: el CLI no es un usuario de la app.
    expect(event).not.toHaveProperty('actorUserId');

    const written = JSON.stringify(event);
    expect(written).not.toContain(temporaryPassword);
    expect(written).not.toContain(fakeHash(temporaryPassword));
    expect(written).not.toContain(EMAIL);
  });
});
