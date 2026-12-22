import type { AuthenticatedUser } from '@arcangel/auth';
import { withTenant } from '@arcangel/database';
import type { AuthRepository } from '../auth/auth.repository';
import type { PasswordHasher } from '../auth/password-hasher.service';
import type { Database } from '../database/database';
import type { OutboxRepository } from '../outbox/outbox.repository';
import {
  ActorNotActiveOwnerError,
  EmailUnavailableError,
  UserNotFoundError,
} from './users.errors';
import type { UserRow, UsersRepository } from './users.repository';
import { UsersService, type CreateUserInput } from './users.service';

/**
 * Igual que en tenant.service.spec.ts: no se imita Kysely, se reemplaza
 * nuestro helper. withTenant llama a `work` con un trx falso, sin BEGIN,
 * set_config ni COMMIT.
 *
 * jest.mock se eleva por encima de los imports: la fábrica solo puede usar
 * variables cuyo nombre empiece con `mock`, y mockTrx se lee al llamarla.
 */
const mockTrx = { fake: 'trx' };
jest.mock('@arcangel/database', () => ({
  // Conserva el resto del paquete; solo se reemplaza withTenant.
  ...jest.requireActual<typeof import('@arcangel/database')>('@arcangel/database'),
  withTenant: jest.fn(
    (_db: unknown, _tenantId: string, work: (trx: unknown) => Promise<unknown>) =>
      work(mockTrx),
  ),
}));

const withTenantMock = withTenant as jest.Mock;

const TENANT_ID = '0193a1b2-0000-7000-8000-0000000000aa';
const ACTOR_ID = '0193a1b2-0000-7000-8000-000000000001';
const NEW_USER_ID = '0193a1b2-0000-7000-8000-000000000002';
const EMAIL = 'vendedora@tienda-ejemplo.mx';

const actor: AuthenticatedUser = {
  userId: ACTOR_ID,
  tenantId: TENANT_ID,
  role: 'owner',
  sessionId: '0193a1b2-0000-7000-8000-0000000000f0',
};

const createdUser: UserRow = {
  id: NEW_USER_ID,
  email: EMAIL,
  display_name: 'Vendedora de ejemplo',
  role: 'seller',
  status: 'active',
  last_login_at: null,
  created_at: new Date('2026-12-22T18:00:00.000Z'),
};

const input: CreateUserInput = {
  actor,
  email: EMAIL,
  displayName: 'Vendedora de ejemplo',
  role: 'seller',
  ipAddress: '203.0.113.10',
  userAgent: 'jest',
};

/** Hash falso, pero distinguible de la contraseña en claro. */
const fakeHash = (password: string) => `argon2-de(${password})`;

describe('UsersService', () => {
  let repository: jest.Mocked<
    Pick<UsersRepository, 'list' | 'count' | 'findById' | 'lockActiveOwner' | 'insert'>
  >;
  let authRepository: jest.Mocked<Pick<AuthRepository, 'insertAuthEvent'>>;
  let outbox: jest.Mocked<Pick<OutboxRepository, 'insertEvent'>>;
  let hasher: jest.Mocked<Pick<PasswordHasher, 'hash'>>;
  let service: UsersService;

  beforeEach(() => {
    // El mock del módulo vive entre tests: se limpian sus llamadas.
    withTenantMock.mockClear();

    repository = {
      list: jest.fn().mockResolvedValue([createdUser]),
      count: jest.fn().mockResolvedValue(1),
      findById: jest.fn().mockResolvedValue(createdUser),
      lockActiveOwner: jest.fn().mockResolvedValue(true),
      insert: jest.fn().mockResolvedValue(createdUser),
    };
    authRepository = { insertAuthEvent: jest.fn().mockResolvedValue(undefined) };
    outbox = { insertEvent: jest.fn().mockResolvedValue(undefined) };
    hasher = { hash: jest.fn((password: string) => Promise.resolve(fakeHash(password))) };

    service = new UsersService(
      {} as Database, // withTenant está simulado: nunca usa la base
      repository as unknown as UsersRepository,
      authRepository as unknown as AuthRepository,
      outbox as unknown as OutboxRepository,
      hasher as unknown as PasswordHasher,
    );
  });

  it('1. listUsers: regresa items, total, limit y offset; list y count reciben el mismo status', async () => {
    const filter = { limit: 20, offset: 40, status: 'active' as const };

    await expect(service.listUsers(TENANT_ID, filter)).resolves.toEqual({
      items: [createdUser],
      total: 1,
      limit: 20,
      offset: 40,
    });

    expect(repository.list).toHaveBeenCalledWith(mockTrx, TENANT_ID, filter);
    // El mismo filtro en los dos: si no, el total no correspondería a la lista.
    expect(repository.count).toHaveBeenCalledWith(mockTrx, TENANT_ID, 'active');
  });

  it('2. getUser sin fila: UserNotFoundError', async () => {
    repository.findById.mockResolvedValue(undefined);

    await expect(service.getUser(TENANT_ID, NEW_USER_ID)).rejects.toBeInstanceOf(
      UserNotFoundError,
    );
  });

  describe('createUser', () => {
    it('3. el hash es de la contraseña que se regresa; insert recibe el hash, nunca la contraseña en claro', async () => {
      const result = await service.createUser(input);

      expect(result.user).toEqual(createdUser);
      expect(hasher.hash).toHaveBeenCalledWith(result.temporaryPassword);
      expect(repository.insert).toHaveBeenCalledWith(
        mockTrx,
        expect.objectContaining({ passwordHash: fakeHash(result.temporaryPassword) }),
      );
      const [, insertData] = repository.insert.mock.calls[0];
      expect(JSON.stringify(insertData)).not.toContain(`"${result.temporaryPassword}"`);
    });

    it('4. el hash se calcula antes de abrir la transacción', async () => {
      await service.createUser(input);

      // Argon2 dentro de la transacción retendría una conexión del pool.
      expect(hasher.hash.mock.invocationCallOrder[0]).toBeLessThan(
        withTenantMock.mock.invocationCallOrder[0],
      );
    });

    it('5. bitácora: userId del creado, actorUserId del actor, user agent recortado a 300', async () => {
      await service.createUser({ ...input, userAgent: 'x'.repeat(500) });

      expect(authRepository.insertAuthEvent).toHaveBeenCalledWith(mockTrx, {
        tenantId: TENANT_ID,
        userId: NEW_USER_ID,
        actorUserId: ACTOR_ID,
        type: 'user_created',
        ipAddress: '203.0.113.10',
        userAgent: 'x'.repeat(300),
      });
    });

    it('6. ni la bitácora ni el outbox contienen la contraseña, el hash ni el correo', async () => {
      const { temporaryPassword } = await service.createUser(input);

      // Solo los datos, sin el trx (posición 0).
      const written = JSON.stringify([
        authRepository.insertAuthEvent.mock.calls.map(([, data]) => data),
        outbox.insertEvent.mock.calls.map(([, data]) => data),
      ]);

      expect(authRepository.insertAuthEvent).toHaveBeenCalledTimes(1);
      expect(outbox.insertEvent).toHaveBeenCalledTimes(1);
      expect(written).not.toContain(temporaryPassword);
      expect(written).not.toContain(fakeHash(temporaryPassword));
      expect(written).not.toContain(EMAIL);
    });

    it('7. actor que ya no es dueño activo: ActorNotActiveOwnerError, sin escribir nada', async () => {
      repository.lockActiveOwner.mockResolvedValue(false);

      await expect(service.createUser(input)).rejects.toBeInstanceOf(ActorNotActiveOwnerError);

      expect(repository.lockActiveOwner).toHaveBeenCalledWith(mockTrx, TENANT_ID, ACTOR_ID);
      expect(repository.insert).not.toHaveBeenCalled();
      expect(authRepository.insertAuthEvent).not.toHaveBeenCalled();
      expect(outbox.insertEvent).not.toHaveBeenCalled();
    });

    it("8. insert falla con 23505 de users_email_uq: EmailUnavailableError", async () => {
      repository.insert.mockRejectedValue({ code: '23505', constraint: 'users_email_uq' });

      await expect(service.createUser(input)).rejects.toBeInstanceOf(EmailUnavailableError);

      expect(authRepository.insertAuthEvent).not.toHaveBeenCalled();
      expect(outbox.insertEvent).not.toHaveBeenCalled();
    });

    it('9. insert falla con 23505 de OTRA restricción: se relanza el error original', async () => {
      const otherViolation = { code: '23505', constraint: 'users_pkey' };
      repository.insert.mockRejectedValue(otherViolation);

      // toBe: el mismo objeto, no uno traducido ni envuelto.
      await expect(service.createUser(input)).rejects.toBe(otherViolation);
    });
  });
});
