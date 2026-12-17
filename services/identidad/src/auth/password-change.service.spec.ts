import type { AuthenticatedUser } from '@arcangel/auth';
import { withTenant } from '@arcangel/database';
import type { Database } from '../database/database';
import {
  AccountLockedError,
  InvalidCurrentPasswordError,
  SamePasswordError,
} from './auth.errors';
import type { AuthRepository, UserCredentials } from './auth.repository';
import { PasswordChangeService } from './password-change.service';
import type { PasswordHasher } from './password-hasher.service';

/**
 * Aquí no se imita Kysely: se reemplaza nuestro propio helper. withTenant
 * llama a `work` con un trx falso, sin BEGIN, set_config ni COMMIT.
 *
 * jest.mock se "eleva" (hoisting) por encima de los imports, así que la
 * fábrica solo puede usar variables cuyo nombre empiece con `mock`. Además,
 * mockTrx se lee dentro de la función, al llamarla, no al crear el mock.
 */
const mockTrx = { fake: 'trx' };
jest.mock('@arcangel/database', () => ({
  // Conserva el resto del paquete (DATABASE, DatabaseModule); solo se
  // reemplaza withTenant.
  ...jest.requireActual<typeof import('@arcangel/database')>('@arcangel/database'),
  withTenant: jest.fn(
    (_db: unknown, _tenantId: string, work: (trx: unknown) => Promise<unknown>) =>
      work(mockTrx),
  ),
}));

const withTenantMock = withTenant as jest.Mock;

const user: AuthenticatedUser = {
  userId: '0193a1b2-0000-7000-8000-000000000001',
  tenantId: '0193a1b2-0000-7000-8000-0000000000aa',
  role: 'owner',
  sessionId: '0193a1b2-0000-7000-8000-0000000000f0',
};

const input = {
  user,
  currentPassword: 'contraseña-actual-de-ejemplo',
  newPassword: 'una frase larga de ejemplo',
  ipAddress: '203.0.113.10',
  userAgent: 'jest',
};

const credentials: UserCredentials = {
  password_hash: 'hash-actual',
  status: 'active',
  locked_until: null,
};

describe('PasswordChangeService.changePassword', () => {
  let repository: jest.Mocked<
    Pick<
      AuthRepository,
      | 'findCredentialsById'
      | 'registerFailedAttempt'
      | 'insertAuthEvent'
      | 'updatePassword'
      | 'revokeOtherUserSessions'
    >
  >;
  let hasher: jest.Mocked<Pick<PasswordHasher, 'hash' | 'verify'>>;
  let service: PasswordChangeService;

  /** Tipos de evento registrados, en orden. */
  const eventTypes = () =>
    repository.insertAuthEvent.mock.calls.map(([, data]) => data.type);

  beforeEach(() => {
    // El mock del módulo vive entre tests: se limpian sus llamadas.
    withTenantMock.mockClear();

    repository = {
      findCredentialsById: jest.fn().mockResolvedValue(credentials),
      registerFailedAttempt: jest.fn(),
      insertAuthEvent: jest.fn().mockResolvedValue(undefined),
      updatePassword: jest.fn().mockResolvedValue(undefined),
      revokeOtherUserSessions: jest.fn().mockResolvedValue(2),
    };
    hasher = {
      hash: jest.fn().mockResolvedValue('hash-nuevo'),
      verify: jest.fn(),
    };

    service = new PasswordChangeService(
      {} as Database, // withTenant está simulado: nunca usa la base
      repository as unknown as AuthRepository,
      hasher as unknown as PasswordHasher,
    );
  });

  it('nueva igual a la actual: SamePasswordError sin consultar nada', async () => {
    await expect(
      service.changePassword({ ...input, newPassword: input.currentPassword }),
    ).rejects.toBeInstanceOf(SamePasswordError);

    expect(withTenantMock).not.toHaveBeenCalled();
    expect(repository.findCredentialsById).not.toHaveBeenCalled();
    expect(hasher.verify).not.toHaveBeenCalled();
    expect(hasher.hash).not.toHaveBeenCalled();
  });

  it('contraseña actual incorrecta: suma un intento y lanza InvalidCurrentPasswordError', async () => {
    hasher.verify.mockResolvedValue(false);
    repository.registerFailedAttempt.mockResolvedValue({ lockedUntil: null });

    await expect(service.changePassword(input)).rejects.toBeInstanceOf(
      InvalidCurrentPasswordError,
    );

    expect(hasher.verify).toHaveBeenCalledWith('hash-actual', input.currentPassword);
    expect(repository.registerFailedAttempt).toHaveBeenCalledWith(
      mockTrx,
      user.userId,
      { maxAttempts: 5, lockMinutes: 15 },
    );
    expect(eventTypes()).toEqual(['login_failed']);
    expect(hasher.hash).not.toHaveBeenCalled();
    expect(repository.updatePassword).not.toHaveBeenCalled();
  });

  it('incorrecta en el quinto intento: registra account_locked y lanza AccountLockedError', async () => {
    const lockedUntil = new Date(Date.now() + 15 * 60_000);
    hasher.verify.mockResolvedValue(false);
    repository.registerFailedAttempt.mockResolvedValue({ lockedUntil });

    const error = await service.changePassword(input).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AccountLockedError);
    expect((error as AccountLockedError).lockedUntil).toEqual(lockedUntil);
    expect(eventTypes()).toEqual(['login_failed', 'account_locked']);
    expect(repository.updatePassword).not.toHaveBeenCalled();
  });

  it('éxito: guarda el hash nuevo, cierra las demás sesiones y registra password_changed', async () => {
    hasher.verify.mockResolvedValue(true);

    await expect(service.changePassword(input)).resolves.toBeUndefined();

    // Todas las transacciones usan el tenant del token (ADR-0002).
    expect(withTenantMock.mock.calls.every(([, tenantId]) => tenantId === user.tenantId)).toBe(true);
    expect(hasher.hash).toHaveBeenCalledWith(input.newPassword);
    expect(repository.updatePassword).toHaveBeenCalledWith(
      mockTrx,
      user.userId,
      'hash-nuevo',
    );
    expect(repository.revokeOtherUserSessions).toHaveBeenCalledWith(
      mockTrx,
      user.userId,
      user.sessionId, // se conserva la sesión desde la que se hizo el cambio
      'password_changed',
    );
    expect(eventTypes()).toEqual(['password_changed']);
    expect(repository.registerFailedAttempt).not.toHaveBeenCalled();
  });
});
