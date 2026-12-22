import type { Database } from '../database/database';
import { InvalidRefreshTokenError } from './auth.errors';
import type { AuthRepository, RefreshTokenForRefresh } from './auth.repository';
import { SessionsService } from './sessions.service';
import type { TokenService } from './token.service';

const TENANT_ID = '0193a1b2-0000-7000-8000-0000000000aa';
const USER_ID = '0193a1b2-0000-7000-8000-000000000001';
const TOKEN_ID = '0193a1b2-0000-7000-8000-000000000101';
const FAMILY_ID = '0193a1b2-0000-7000-8000-0000000000f0';
const ORIGINAL_EXPIRES_AT = new Date(Date.now() + 10 * 24 * 60 * 60_000);
// Distinta a la original: si el service la usara, el caso 4 fallaría.
const NEW_TOKEN_EXPIRES_AT = new Date(Date.now() + 14 * 24 * 60 * 60_000);

const input = {
  refreshToken: 'refresh-token-anterior',
  ipAddress: '203.0.113.10',
  userAgent: 'jest',
};

function buildToken(
  overrides: Partial<RefreshTokenForRefresh> = {},
): RefreshTokenForRefresh {
  return {
    id: TOKEN_ID,
    tenant_id: TENANT_ID,
    user_id: USER_ID,
    family_id: FAMILY_ID,
    device_name: 'Caja tianguis',
    expires_at: ORIGINAL_EXPIRES_AT,
    used_at: null,
    revoked_at: null,
    display_name: 'Dueño de ejemplo',
    role: 'owner',
    user_status: 'active',
    tenant_status: 'active',
    ...overrides,
  };
}

/**
 * Base falsa, igual que en auth.service.spec.ts: transaction().execute(fn)
 * llama a fn con un trx que solo sabe ejecutar el `set_config` (SQL crudo).
 * No hace BEGIN, COMMIT ni ROLLBACK: estos tests prueban decisiones, no
 * semántica transaccional.
 */
function buildFakeDb() {
  const trx = {
    getExecutor: () => ({
      transformQuery: (node: unknown) => node,
      compileQuery: () => ({ sql: '', parameters: [], query: {} }),
      executeQuery: jest.fn().mockResolvedValue({ rows: [] }),
    }),
  };
  const db = {
    transaction: () => ({
      execute: (fn: (t: typeof trx) => Promise<unknown>) => fn(trx),
    }),
  };
  return { db: db as unknown as Database, trx };
}

describe('SessionsService', () => {
  let repository: jest.Mocked<
    Pick<
      AuthRepository,
      | 'findRefreshTokenByHash'
      | 'lockUserForSession'
      | 'markRefreshTokenUsed'
      | 'revokeRefreshTokenFamily'
      | 'insertRefreshToken'
      | 'insertAuthEvent'
    >
  >;
  let tokens: jest.Mocked<
    Pick<
      TokenService,
      'hashRefreshToken' | 'createRefreshToken' | 'issueAccessToken'
    >
  >;
  let fakeDb: ReturnType<typeof buildFakeDb>;
  let service: SessionsService;

  /** Tipos de evento registrados, en orden. */
  const eventTypes = () =>
    repository.insertAuthEvent.mock.calls.map(([, data]) => data.type);

  /** Verifica el resultado de un reúso (pasos 3 y 6 del service). */
  const expectReuseHandled = () => {
    expect(repository.revokeRefreshTokenFamily).toHaveBeenCalledWith(
      fakeDb.trx,
      FAMILY_ID,
      'reuse_detected',
    );
    expect(eventTypes()).toEqual(['token_reuse_detected']);
    expect(repository.insertRefreshToken).not.toHaveBeenCalled();
    expect(tokens.issueAccessToken).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    repository = {
      findRefreshTokenByHash: jest.fn(),
      lockUserForSession: jest.fn().mockResolvedValue(true),
      markRefreshTokenUsed: jest.fn(),
      revokeRefreshTokenFamily: jest.fn().mockResolvedValue(1),
      insertRefreshToken: jest.fn().mockResolvedValue(undefined),
      insertAuthEvent: jest.fn().mockResolvedValue(undefined),
    };
    tokens = {
      hashRefreshToken: jest.fn().mockReturnValue('b'.repeat(64)),
      createRefreshToken: jest.fn().mockReturnValue({
        token: 'refresh-token-nuevo',
        tokenHash: 'c'.repeat(64),
        expiresAt: NEW_TOKEN_EXPIRES_AT,
      }),
      issueAccessToken: jest
        .fn()
        .mockResolvedValue({ token: 'access-token-ficticio', expiresIn: 900 }),
    };
    fakeDb = buildFakeDb();

    service = new SessionsService(
      fakeDb.db,
      repository as unknown as AuthRepository,
      tokens as unknown as TokenService,
    );
  });

  describe('refresh', () => {
    it('token desconocido: lanza InvalidRefreshTokenError sin escribir nada', async () => {
      repository.findRefreshTokenByHash.mockResolvedValue(undefined);

      await expect(service.refresh(input)).rejects.toBeInstanceOf(
        InvalidRefreshTokenError,
      );

      // Se busca por el hash, nunca por el token.
      expect(tokens.hashRefreshToken).toHaveBeenCalledWith(input.refreshToken);
      expect(repository.findRefreshTokenByHash).toHaveBeenCalledWith(
        fakeDb.trx,
        'b'.repeat(64),
      );
      expect(repository.markRefreshTokenUsed).not.toHaveBeenCalled();
      expect(repository.revokeRefreshTokenFamily).not.toHaveBeenCalled();
      expect(repository.insertAuthEvent).not.toHaveBeenCalled();
    });

    it('token ya usado: revoca la familia, registra el reúso y lanza el error', async () => {
      repository.findRefreshTokenByHash.mockResolvedValue(
        buildToken({ used_at: new Date(Date.now() - 60_000) }),
      );

      await expect(service.refresh(input)).rejects.toBeInstanceOf(
        InvalidRefreshTokenError,
      );

      // El reúso se detecta con la lectura: ni siquiera intenta canjearlo.
      expect(repository.markRefreshTokenUsed).not.toHaveBeenCalled();
      expectReuseHandled();
    });

    it('markRefreshTokenUsed regresa false (carrera): mismo resultado que el reúso', async () => {
      repository.findRefreshTokenByHash.mockResolvedValue(buildToken());
      repository.markRefreshTokenUsed.mockResolvedValue(false);

      await expect(service.refresh(input)).rejects.toBeInstanceOf(
        InvalidRefreshTokenError,
      );

      expect(repository.markRefreshTokenUsed).toHaveBeenCalledWith(
        fakeDb.trx,
        TOKEN_ID,
      );
      expectReuseHandled();
    });

    it('lockUserForSession regresa false (lo dieron de baja): lanza el error sin escribir nada', async () => {
      repository.findRefreshTokenByHash.mockResolvedValue(buildToken());
      repository.lockUserForSession.mockResolvedValue(false);

      await expect(service.refresh(input)).rejects.toBeInstanceOf(
        InvalidRefreshTokenError,
      );

      expect(repository.lockUserForSession).toHaveBeenCalledWith(
        fakeDb.trx,
        USER_ID,
      );
      // La baja ya revocó sus sesiones: ni canje, ni token nuevo, ni evento.
      expect(repository.markRefreshTokenUsed).not.toHaveBeenCalled();
      expect(repository.revokeRefreshTokenFamily).not.toHaveBeenCalled();
      expect(repository.insertRefreshToken).not.toHaveBeenCalled();
      expect(repository.insertAuthEvent).not.toHaveBeenCalled();
      expect(tokens.issueAccessToken).not.toHaveBeenCalled();
    });

    it('bloquea al usuario antes de canjear el token (orden usuario → tokens)', async () => {
      repository.findRefreshTokenByHash.mockResolvedValue(buildToken());
      repository.markRefreshTokenUsed.mockResolvedValue(true);

      await service.refresh(input);

      // El orden inverso podría causar deadlocks con PasswordChangeService.
      const [lockOrder] = repository.lockUserForSession.mock.invocationCallOrder;
      const [markOrder] = repository.markRefreshTokenUsed.mock.invocationCallOrder;
      expect(lockOrder).toBeDefined();
      expect(markOrder).toBeDefined();
      expect(lockOrder).toBeLessThan(markOrder);
    });

    it('éxito: el token nuevo hereda family_id y expires_at del anterior', async () => {
      repository.findRefreshTokenByHash.mockResolvedValue(buildToken());
      repository.markRefreshTokenUsed.mockResolvedValue(true);

      const result = await service.refresh(input);

      expect(repository.insertRefreshToken).toHaveBeenCalledWith(fakeDb.trx, {
        tenantId: TENANT_ID,
        userId: USER_ID,
        tokenHash: 'c'.repeat(64),
        familyId: FAMILY_ID,
        deviceName: 'Caja tianguis',
        expiresAt: ORIGINAL_EXPIRES_AT, // no NEW_TOKEN_EXPIRES_AT
      });
      expect(repository.revokeRefreshTokenFamily).not.toHaveBeenCalled();
      expect(eventTypes()).toEqual(['token_refreshed']);
      expect(result).toEqual({
        accessToken: 'access-token-ficticio',
        expiresIn: 900,
        refreshToken: 'refresh-token-nuevo',
        user: {
          id: USER_ID,
          displayName: 'Dueño de ejemplo',
          role: 'owner',
          tenantId: TENANT_ID,
        },
      });
    });
  });

  describe('logout', () => {
    it('token desconocido: termina sin error y sin escribir nada', async () => {
      repository.findRefreshTokenByHash.mockResolvedValue(undefined);

      await expect(service.logout(input)).resolves.toBeUndefined();

      expect(repository.revokeRefreshTokenFamily).not.toHaveBeenCalled();
      expect(repository.insertAuthEvent).not.toHaveBeenCalled();
    });
  });
});
