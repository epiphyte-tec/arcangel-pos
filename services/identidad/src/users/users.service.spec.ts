import type { AuthenticatedUser } from '@arcangel/auth';
import { withTenant } from '@arcangel/database';
import type { AuthRepository } from '../auth/auth.repository';
import type { PasswordHasher } from '../auth/password-hasher.service';
import type { Database } from '../database/database';
import type { OutboxRepository } from '../outbox/outbox.repository';
import {
  ActorNotActiveOwnerError,
  CannotModifySelfError,
  EmailUnavailableError,
  EmptyUserUpdateError,
  UserNotFoundError,
} from './users.errors';
import type { UserRow, UsersRepository } from './users.repository';
import {
  UsersService,
  type CreateUserInput,
  type UpdateUserInput,
  type UserAdminInput,
} from './users.service';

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
    Pick<
      UsersRepository,
      | 'list'
      | 'count'
      | 'findById'
      | 'lockActiveOwner'
      | 'insert'
      | 'lockTenantForUserAdmin'
      | 'findByIdForUpdate'
      | 'update'
    >
  >;
  let authRepository: jest.Mocked<
    Pick<AuthRepository, 'insertAuthEvent' | 'revokeAllUserSessions' | 'updatePassword'>
  >;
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
      lockTenantForUserAdmin: jest.fn().mockResolvedValue(undefined),
      findByIdForUpdate: jest.fn().mockResolvedValue(createdUser),
      // Por defecto, la fila leída con los cambios aplicados, como haría la base.
      update: jest.fn<
        ReturnType<UsersRepository['update']>,
        Parameters<UsersRepository['update']>
      >((_trx, _tenantId, _userId, changes) =>
        Promise.resolve({
          ...createdUser,
          ...(changes.displayName !== undefined && { display_name: changes.displayName }),
          ...(changes.role !== undefined && { role: changes.role }),
          ...(changes.status !== undefined && { status: changes.status }),
        }),
      ),
    };
    authRepository = {
      insertAuthEvent: jest.fn().mockResolvedValue(undefined),
      revokeAllUserSessions: jest.fn().mockResolvedValue(2),
      updatePassword: jest.fn().mockResolvedValue(undefined),
    };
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

  describe('updateUser', () => {
    /** Edición de la vendedora (createdUser) por el dueño (actor). */
    const update = (
      changes: UpdateUserInput['changes'],
      overrides: Partial<UpdateUserInput> = {},
    ): Promise<UserRow> =>
      service.updateUser({
        actor,
        userId: NEW_USER_ID,
        changes,
        ipAddress: '203.0.113.10',
        userAgent: 'jest',
        ...overrides,
      });

    /** La fila del propio actor, como la regresaría la base (id en minúsculas). */
    const actorRow: UserRow = { ...createdUser, id: ACTOR_ID, role: 'owner' };

    /** Tipos de evento de bitácora registrados, en orden. */
    const auditTypes = () =>
      authRepository.insertAuthEvent.mock.calls.map(([, data]) => data.type);

    const expectNothingWritten = () => {
      expect(repository.update).not.toHaveBeenCalled();
      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
      expect(authRepository.insertAuthEvent).not.toHaveBeenCalled();
      expect(outbox.insertEvent).not.toHaveBeenCalled();
    };

    it('1. sin cambios ({}): EmptyUserUpdateError sin abrir la transacción', async () => {
      await expect(update({})).rejects.toBeInstanceOf(EmptyUserUpdateError);

      expect(withTenantMock).not.toHaveBeenCalled();
    });

    it('2. el actor envía su propio role: CannotModifySelfError sin escribir nada', async () => {
      repository.findByIdForUpdate.mockResolvedValue(actorRow);

      await expect(update({ role: 'seller' }, { userId: ACTOR_ID })).rejects.toBeInstanceOf(
        CannotModifySelfError,
      );

      expectNothingWritten();
    });

    it('3. el actor envía su propio status: CannotModifySelfError sin escribir nada', async () => {
      repository.findByIdForUpdate.mockResolvedValue(actorRow);

      await expect(update({ status: 'disabled' }, { userId: ACTOR_ID })).rejects.toBeInstanceOf(
        CannotModifySelfError,
      );

      expectNothingWritten();
    });

    it('4. el actor cambia su propio displayName: se permite', async () => {
      repository.findByIdForUpdate.mockResolvedValue(actorRow);
      repository.update.mockResolvedValue({ ...actorRow, display_name: 'Dueño renombrado' });

      await expect(
        update({ displayName: 'Dueño renombrado' }, { userId: ACTOR_ID }),
      ).resolves.toMatchObject({ id: ACTOR_ID, display_name: 'Dueño renombrado' });

      expect(repository.update).toHaveBeenCalledWith(mockTrx, TENANT_ID, ACTOR_ID, {
        displayName: 'Dueño renombrado',
        role: undefined,
        status: undefined,
      });
      expect(auditTypes()).toEqual(['user_updated']);
    });

    it('5. orden de bloqueos: tienda, actor, usuario', async () => {
      await update({ displayName: 'Otro nombre' });

      const [tenantOrder] = repository.lockTenantForUserAdmin.mock.invocationCallOrder;
      const [actorOrder] = repository.lockActiveOwner.mock.invocationCallOrder;
      const [userOrder] = repository.findByIdForUpdate.mock.invocationCallOrder;
      expect(tenantOrder).toBeDefined();
      expect(actorOrder).toBeDefined();
      expect(userOrder).toBeDefined();
      expect(tenantOrder).toBeLessThan(actorOrder);
      expect(actorOrder).toBeLessThan(userOrder);

      expect(repository.lockTenantForUserAdmin).toHaveBeenCalledWith(mockTrx, TENANT_ID);
      expect(repository.lockActiveOwner).toHaveBeenCalledWith(mockTrx, TENANT_ID, ACTOR_ID);
      expect(repository.findByIdForUpdate).toHaveBeenCalledWith(mockTrx, TENANT_ID, NEW_USER_ID);
    });

    it('6. el actor ya no es dueño activo: ActorNotActiveOwnerError sin escribir nada', async () => {
      repository.lockActiveOwner.mockResolvedValue(false);

      await expect(update({ status: 'disabled' })).rejects.toBeInstanceOf(
        ActorNotActiveOwnerError,
      );

      expect(repository.findByIdForUpdate).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('7. el usuario no existe: UserNotFoundError sin escribir nada', async () => {
      repository.findByIdForUpdate.mockResolvedValue(undefined);

      await expect(update({ status: 'disabled' })).rejects.toBeInstanceOf(UserNotFoundError);

      expectNothingWritten();
    });

    it('8. valores iguales a los actuales: regresa la fila sin UPDATE, bitácora ni outbox', async () => {
      await expect(
        update({
          displayName: createdUser.display_name,
          role: createdUser.role,
          status: createdUser.status,
        }),
      ).resolves.toBe(createdUser);

      expectNothingWritten();
    });

    it("9. baja: revoca con 'user_disabled', registra 'user_disabled' con actorUserId y publica UserUpdated", async () => {
      await update({ status: 'disabled' }, { userAgent: 'x'.repeat(500) });

      expect(authRepository.revokeAllUserSessions).toHaveBeenCalledWith(
        mockTrx,
        NEW_USER_ID,
        'user_disabled',
      );
      expect(authRepository.insertAuthEvent).toHaveBeenCalledTimes(1);
      expect(authRepository.insertAuthEvent).toHaveBeenCalledWith(mockTrx, {
        tenantId: TENANT_ID,
        userId: NEW_USER_ID, // el afectado
        actorUserId: ACTOR_ID, // quien lo dio de baja
        type: 'user_disabled',
        ipAddress: '203.0.113.10',
        userAgent: 'x'.repeat(300),
      });
      expect(outbox.insertEvent).toHaveBeenCalledTimes(1);
      expect(outbox.insertEvent).toHaveBeenCalledWith(
        mockTrx,
        expect.objectContaining({ eventType: 'UserUpdated' }),
      );
      // Usuario primero, tokens después (el mismo orden que el refresh).
      expect(repository.update.mock.invocationCallOrder[0]).toBeLessThan(
        authRepository.revokeAllUserSessions.mock.invocationCallOrder[0],
      );
    });

    it("10. baja y nombre a la vez: registra 'user_disabled' y 'user_updated'", async () => {
      await update({ status: 'disabled', displayName: 'Exvendedora' });

      expect(auditTypes()).toEqual(['user_disabled', 'user_updated']);
      expect(authRepository.revokeAllUserSessions).toHaveBeenCalledTimes(1);
    });

    it("11. reactivación: registra 'user_updated' y no revoca sesiones", async () => {
      repository.findByIdForUpdate.mockResolvedValue({ ...createdUser, status: 'disabled' });

      await update({ status: 'active' });

      expect(auditTypes()).toEqual(['user_updated']);
      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
    });

    it("12. cambio de rol: registra 'user_updated' y no revoca sesiones", async () => {
      await update({ role: 'owner' });

      expect(auditTypes()).toEqual(['user_updated']);
      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
    });

    it('13. el payload de UserUpdated sale de la fila del UPDATE, incluye status y no el correo', async () => {
      // La fila que regresa la base difiere de lo enviado: si el payload se
      // armara con `changes` o con la fila leída antes, este caso fallaría.
      repository.update.mockResolvedValue({
        ...createdUser,
        display_name: 'Nombre según la base',
        status: 'disabled',
      });

      await update({ displayName: 'Nombre enviado', status: 'disabled' });

      const [[, event]] = outbox.insertEvent.mock.calls;
      expect(event).toEqual({
        tenantId: TENANT_ID,
        eventType: 'UserUpdated',
        payload: {
          userId: NEW_USER_ID,
          tenantId: TENANT_ID,
          displayName: 'Nombre según la base',
          role: 'seller',
          status: 'disabled',
          updatedAt: expect.any(String),
        },
      });
      expect(JSON.stringify(event)).not.toContain(EMAIL);
    });

    it('14. el actor envía su propio id en MAYÚSCULAS con status disabled: CannotModifySelfError', async () => {
      // El token trae el id normalizado (minúsculas); la URL, en mayúsculas.
      // Postgres encuentra la misma fila, pero `===` entre los dos fallaría.
      const actorWithLetters: AuthenticatedUser = {
        ...actor,
        userId: '0193a1b2-0000-7000-8000-00000000abcd',
      };
      const upperId = actorWithLetters.userId.toUpperCase();
      // Sin letras en el id, toUpperCase no cambiaría nada y la prueba no
      // probaría lo que dice.
      expect(upperId).not.toBe(actorWithLetters.userId);
      repository.findByIdForUpdate.mockResolvedValue({
        ...actorRow,
        id: actorWithLetters.userId,
      });

      await expect(
        update({ status: 'disabled' }, { actor: actorWithLetters, userId: upperId }),
      ).rejects.toBeInstanceOf(CannotModifySelfError);

      expect(repository.findByIdForUpdate).toHaveBeenCalledWith(mockTrx, TENANT_ID, upperId);
      expectNothingWritten();
    });
  });

  /** Operación de administración del dueño (actor) sobre la vendedora. */
  const adminInput = (overrides: Partial<UserAdminInput> = {}): UserAdminInput => ({
    actor,
    userId: NEW_USER_ID,
    ipAddress: '203.0.113.10',
    userAgent: 'jest',
    ...overrides,
  });

  /** La fila del propio actor, como la regresaría la base (id en minúsculas). */
  const ownActorRow: UserRow = { ...createdUser, id: ACTOR_ID, role: 'owner' };

  describe('revokeSessions', () => {
    it("1. con sesiones vivas: revoca con 'admin_revoked' y registra 'sessions_revoked' con actorUserId", async () => {
      await service.revokeSessions(adminInput({ userAgent: 'x'.repeat(500) }));

      expect(authRepository.revokeAllUserSessions).toHaveBeenCalledWith(
        mockTrx,
        NEW_USER_ID,
        'admin_revoked',
      );
      expect(authRepository.insertAuthEvent).toHaveBeenCalledTimes(1);
      expect(authRepository.insertAuthEvent).toHaveBeenCalledWith(mockTrx, {
        tenantId: TENANT_ID,
        userId: NEW_USER_ID, // el afectado
        actorUserId: ACTOR_ID, // quien cerró sus sesiones
        type: 'sessions_revoked',
        ipAddress: '203.0.113.10',
        userAgent: 'x'.repeat(300),
      });
      expect(outbox.insertEvent).not.toHaveBeenCalled();
    });

    it('2. sin sesiones vivas (0): no falla y no registra evento', async () => {
      authRepository.revokeAllUserSessions.mockResolvedValue(0);

      await expect(service.revokeSessions(adminInput())).resolves.toBeUndefined();

      expect(authRepository.revokeAllUserSessions).toHaveBeenCalledTimes(1);
      expect(authRepository.insertAuthEvent).not.toHaveBeenCalled();
    });

    it('3. sobre uno mismo: se permite', async () => {
      repository.findByIdForUpdate.mockResolvedValue(ownActorRow);

      await expect(
        service.revokeSessions(adminInput({ userId: ACTOR_ID })),
      ).resolves.toBeUndefined();

      expect(authRepository.revokeAllUserSessions).toHaveBeenCalledWith(
        mockTrx,
        ACTOR_ID,
        'admin_revoked',
      );
      expect(authRepository.insertAuthEvent).toHaveBeenCalledWith(
        mockTrx,
        expect.objectContaining({ userId: ACTOR_ID, actorUserId: ACTOR_ID, type: 'sessions_revoked' }),
      );
    });

    it('4. usuario inexistente: UserNotFoundError sin revocar nada', async () => {
      repository.findByIdForUpdate.mockResolvedValue(undefined);

      await expect(service.revokeSessions(adminInput())).rejects.toBeInstanceOf(
        UserNotFoundError,
      );

      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
      expect(authRepository.insertAuthEvent).not.toHaveBeenCalled();
    });

    it('5. actor que ya no es dueño activo: ActorNotActiveOwnerError sin revocar nada', async () => {
      repository.lockActiveOwner.mockResolvedValue(false);

      await expect(service.revokeSessions(adminInput())).rejects.toBeInstanceOf(
        ActorNotActiveOwnerError,
      );

      expect(repository.findByIdForUpdate).not.toHaveBeenCalled();
      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
      expect(authRepository.insertAuthEvent).not.toHaveBeenCalled();
    });
  });

  describe('resetPassword', () => {
    it("6. éxito: updatePassword recibe el hash de la contraseña que se regresa; revoca y registra 'password_reset'", async () => {
      const temporaryPassword = await service.resetPassword(
        adminInput({ userAgent: 'x'.repeat(500) }),
      );

      expect(hasher.hash).toHaveBeenCalledWith(temporaryPassword);
      expect(authRepository.updatePassword).toHaveBeenCalledWith(
        mockTrx,
        NEW_USER_ID,
        fakeHash(temporaryPassword),
      );
      expect(authRepository.revokeAllUserSessions).toHaveBeenCalledWith(
        mockTrx,
        NEW_USER_ID,
        'password_reset',
      );
      expect(authRepository.insertAuthEvent).toHaveBeenCalledTimes(1);
      expect(authRepository.insertAuthEvent).toHaveBeenCalledWith(mockTrx, {
        tenantId: TENANT_ID,
        userId: NEW_USER_ID,
        actorUserId: ACTOR_ID,
        type: 'password_reset',
        ipAddress: '203.0.113.10',
        userAgent: 'x'.repeat(300),
      });
    });

    it('7. el hash se calcula antes de abrir la transacción', async () => {
      await service.resetPassword(adminInput());

      const [hashOrder] = hasher.hash.mock.invocationCallOrder;
      const [trxOrder] = withTenantMock.mock.invocationCallOrder;
      expect(hashOrder).toBeDefined();
      expect(trxOrder).toBeDefined();
      // Argon2 dentro de la transacción retendría la conexión y los bloqueos.
      expect(hashOrder).toBeLessThan(trxOrder);
    });

    it('8. orden: updatePassword antes que revokeAllUserSessions', async () => {
      await service.resetPassword(adminInput());

      const [updateOrder] = authRepository.updatePassword.mock.invocationCallOrder;
      const [revokeOrder] = authRepository.revokeAllUserSessions.mock.invocationCallOrder;
      expect(updateOrder).toBeDefined();
      expect(revokeOrder).toBeDefined();
      // Usuario primero, tokens después: el mismo orden que el refresh.
      expect(updateOrder).toBeLessThan(revokeOrder);
    });

    it('9. sobre uno mismo con el id en MAYÚSCULAS: CannotModifySelfError sin cambiar ni revocar', async () => {
      const upperId = ACTOR_ID.toUpperCase();
      // Sin letras en el id, toUpperCase no cambiaría nada y la prueba no
      // probaría lo que dice.
      expect(upperId).not.toBe(ACTOR_ID);
      repository.findByIdForUpdate.mockResolvedValue(ownActorRow);

      await expect(
        service.resetPassword(adminInput({ userId: upperId })),
      ).rejects.toBeInstanceOf(CannotModifySelfError);

      expect(repository.findByIdForUpdate).toHaveBeenCalledWith(mockTrx, TENANT_ID, upperId);
      expect(authRepository.updatePassword).not.toHaveBeenCalled();
      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
      expect(authRepository.insertAuthEvent).not.toHaveBeenCalled();
    });

    it('10. usuario inexistente: UserNotFoundError sin escribir nada', async () => {
      repository.findByIdForUpdate.mockResolvedValue(undefined);

      await expect(service.resetPassword(adminInput())).rejects.toBeInstanceOf(
        UserNotFoundError,
      );

      expect(authRepository.updatePassword).not.toHaveBeenCalled();
      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
      expect(authRepository.insertAuthEvent).not.toHaveBeenCalled();
      expect(outbox.insertEvent).not.toHaveBeenCalled();
    });

    it('11. la bitácora no contiene la contraseña ni el hash, y no se publica nada en el outbox', async () => {
      const temporaryPassword = await service.resetPassword(adminInput());

      // Solo los datos, sin el trx (posición 0).
      const audit = JSON.stringify(
        authRepository.insertAuthEvent.mock.calls.map(([, data]) => data),
      );

      expect(authRepository.insertAuthEvent).toHaveBeenCalledTimes(1);
      expect(audit).not.toContain(temporaryPassword);
      expect(audit).not.toContain(fakeHash(temporaryPassword));
      expect(outbox.insertEvent).not.toHaveBeenCalled();
    });
  });
});
