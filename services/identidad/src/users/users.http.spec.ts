import {
  AccessTokenVerifier,
  InvalidAccessTokenError,
  type AuthenticatedUser,
} from '@arcangel/auth';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../app.module';
import { AuthRepository } from '../auth/auth.repository';
import { configureApp } from '../configure-app';
import { SigningKeysService } from '../keys/signing-keys.service';
import { OutboxRepository } from '../outbox/outbox.repository';
import { UsersRepository, type UserRow } from './users.repository';

/**
 * Prueba HTTP de /v1/users: AppModule real y configureApp (la misma
 * configuración que main.ts), con peticiones de verdad vía supertest.
 *
 * Reales: guards globales (JwtAuthGuard, RolesGuard), ValidationPipe,
 * ProblemDetailsFilter, UsersController, UsersService y PasswordHasher
 * (Argon2 de verdad: el alta tarda unas decenas de ms).
 * Simulados solo los bordes: la verificación criptográfica del token, las
 * llaves, los repositories y withTenant. Sin base de datos ni llave RSA.
 *
 * jest.mock se eleva por encima de los imports: la fábrica solo puede usar
 * variables cuyo nombre empiece con `mock`, y mockTrx se lee al llamarla.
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

const TENANT_ID = '0193a1b2-0000-7000-8000-0000000000aa';
const OWNER_ID = '0193a1b2-0000-7000-8000-000000000001';
const USER_ID = '0193a1b2-0000-7000-8000-000000000002';

/** El "token" es el rol: 'owner' o 'seller'. Cualquier otro es inválido. */
function userFor(token: string): AuthenticatedUser {
  if (token !== 'owner' && token !== 'seller') {
    throw new InvalidAccessTokenError();
  }
  return {
    userId: OWNER_ID,
    tenantId: TENANT_ID,
    role: token,
    sessionId: '0193a1b2-0000-7000-8000-0000000000f0',
  };
}

// La fila simulada trae columnas que NO deben salir: si el controller
// devolviera la fila tal cual, el toEqual exacto lo delataría.
const row = {
  id: USER_ID,
  email: 'vendedora@tienda-ejemplo.mx',
  display_name: 'Vendedora de ejemplo',
  role: 'seller',
  status: 'active',
  last_login_at: null,
  created_at: new Date('2026-12-22T18:00:00.000Z'),
  password_hash: '$argon2id$v=19$no-debe-salir',
  failed_login_count: 0,
} as UserRow;

/** Lo que el contrato permite ver de un usuario: exactamente estos 7 campos. */
const userResponse = {
  id: USER_ID,
  email: 'vendedora@tienda-ejemplo.mx',
  displayName: 'Vendedora de ejemplo',
  role: 'seller',
  status: 'active',
  lastLoginAt: null,
  createdAt: '2026-12-22T18:00:00.000Z',
};

const validBody = {
  email: 'Vendedora@Tienda-Ejemplo.MX',
  displayName: 'Vendedora de ejemplo',
  role: 'seller',
};

describe('/v1/users (HTTP)', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let app: NestExpressApplication;
  let http: App;

  const repository = {
    list: jest.fn(),
    count: jest.fn(),
    findById: jest.fn(),
    lockActiveOwner: jest.fn(),
    insert: jest.fn(),
    lockTenantForUserAdmin: jest.fn(),
    findByIdForUpdate: jest.fn(),
    update: jest.fn(),
  };
  const authRepository = {
    insertAuthEvent: jest.fn(),
    revokeAllUserSessions: jest.fn(),
    updatePassword: jest.fn(),
  };
  const outbox = { insertEvent: jest.fn() };

  beforeAll(async () => {
    // Puerto 1: si algo intentara conectarse, fallaría de inmediato.
    process.env.DATABASE_URL = 'postgres://x:x@localhost:1/x';

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AccessTokenVerifier)
      .useValue({ verify: (token: string) => Promise.resolve().then(() => userFor(token)) })
      // Sin onModuleInit: no intenta leer JWT_PRIVATE_KEY_FILE en app.init().
      .overrideProvider(SigningKeysService)
      .useValue({ getJwks: () => ({ keys: [] }) })
      .overrideProvider(UsersRepository)
      .useValue(repository)
      .overrideProvider(AuthRepository)
      .useValue(authRepository)
      .overrideProvider(OutboxRepository)
      .useValue(outbox)
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as App;
  });

  afterAll(async () => {
    // Cierra la app (y con ella el Pool, que no tiene conexiones) y restaura
    // el entorno para otras suites.
    await app?.close();
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  beforeEach(() => {
    repository.list.mockReset().mockResolvedValue([row]);
    repository.count.mockReset().mockResolvedValue(1);
    repository.findById.mockReset().mockResolvedValue(row);
    repository.lockActiveOwner.mockReset().mockResolvedValue(true);
    repository.insert.mockReset().mockResolvedValue(row);
    repository.lockTenantForUserAdmin.mockReset().mockResolvedValue(undefined);
    repository.findByIdForUpdate.mockReset().mockResolvedValue(row);
    // Por defecto, la fila con los cambios aplicados, como haría la base.
    repository.update
      .mockReset()
      .mockImplementation(
        (_trx: unknown, _tenantId: string, _userId: string, changes: Record<string, unknown>) =>
          Promise.resolve({
            ...row,
            ...(changes.displayName !== undefined && { display_name: changes.displayName }),
            ...(changes.role !== undefined && { role: changes.role }),
            ...(changes.status !== undefined && { status: changes.status }),
          }),
      );
    authRepository.insertAuthEvent.mockReset().mockResolvedValue(undefined);
    authRepository.revokeAllUserSessions.mockReset().mockResolvedValue(2);
    authRepository.updatePassword.mockReset().mockResolvedValue(undefined);
    outbox.insertEvent.mockReset().mockResolvedValue(undefined);
  });

  it('1. GET sin token: 401', async () => {
    const res = await request(http).get('/v1/users');

    expect(res.status).toBe(401);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
  });

  it('2. GET con seller: 403, sin llamar al repository', async () => {
    const res = await request(http).get('/v1/users').auth('seller', { type: 'bearer' });

    expect(res.status).toBe(403);
    expect(repository.list).not.toHaveBeenCalled();
    expect(repository.count).not.toHaveBeenCalled();
  });

  it('3. POST de seller con body inválido: 403, no 400 (el guard corre antes que el pipe)', async () => {
    const res = await request(http)
      .post('/v1/users')
      .auth('seller', { type: 'bearer' })
      .send({ email: 'no-es-correo', role: 'admin', password: 'x' });

    expect(res.status).toBe(403);
    expect(repository.lockActiveOwner).not.toHaveBeenCalled();
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it('4. GET con owner sin parámetros: 200, limit 50 y offset 0, solo los 7 campos del contrato', async () => {
    const res = await request(http).get('/v1/users').auth('owner', { type: 'bearer' });

    expect(res.status).toBe(200);
    // toEqual exacto: ni password_hash ni failed_login_count, aunque la fila los traiga.
    expect(res.body).toEqual({ items: [userResponse], total: 1, limit: 50, offset: 0 });
    expect(repository.list).toHaveBeenCalledWith(mockTrx, TENANT_ID, {
      limit: 50,
      offset: 0,
      status: undefined,
    });
  });

  it('5. GET ?limit=10&offset=20&status=disabled: llegan como números y con el status', async () => {
    const res = await request(http)
      .get('/v1/users?limit=10&offset=20&status=disabled')
      .auth('owner', { type: 'bearer' });

    expect(res.status).toBe(200);
    // toEqual distingue 10 de '10': la query string llega como texto y debe
    // convertirse antes de llegar al repository (LIMIT con un string).
    expect(repository.list).toHaveBeenCalledWith(mockTrx, TENANT_ID, {
      limit: 10,
      offset: 20,
      status: 'disabled',
    });
    expect(repository.count).toHaveBeenCalledWith(mockTrx, TENANT_ID, 'disabled');
  });

  it.each([
    ['limit=0'],
    ['limit=201'],
    ['offset=-1'],
    ['status=otro'],
  ])('6. GET ?%s: 400 sin tocar el repository', async (query) => {
    const res = await request(http).get(`/v1/users?${query}`).auth('owner', { type: 'bearer' });

    expect(res.status).toBe(400);
    expect(repository.list).not.toHaveBeenCalled();
    expect(repository.count).not.toHaveBeenCalled();
  });

  it('7. GET /:id con un id que no es UUID: 400', async () => {
    const res = await request(http).get('/v1/users/123').auth('owner', { type: 'bearer' });

    expect(res.status).toBe(400);
    expect(repository.findById).not.toHaveBeenCalled();
  });

  it('8. GET /:id inexistente (o de otra tienda): 404 en Problem Details', async () => {
    repository.findById.mockResolvedValue(undefined);

    const res = await request(http)
      .get('/v1/users/0193a1b2-0000-7000-8000-0000000000ff')
      .auth('owner', { type: 'bearer' });

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ type: 'about:blank', title: 'Not Found', status: 404 });
  });

  it('9. POST válido: 201, no-store, exactamente { user, temporaryPassword }, correo en minúsculas', async () => {
    const res = await request(http)
      .post('/v1/users')
      .auth('owner', { type: 'bearer' })
      .send(validBody);

    expect(res.status).toBe(201);
    // La respuesta lleva una contraseña: nadie debe guardarla en caché.
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      user: userResponse,
      temporaryPassword: expect.stringMatching(/^[A-Za-z0-9_-]{24}$/),
    });
    expect(repository.insert).toHaveBeenCalledWith(
      mockTrx,
      expect.objectContaining({ email: 'vendedora@tienda-ejemplo.mx', tenantId: TENANT_ID }),
    );
  });

  it('10. POST con correo repetido: 409 con type terminado en #email-unavailable', async () => {
    repository.insert.mockRejectedValue({ code: '23505', constraint: 'users_email_uq' });

    const res = await request(http)
      .post('/v1/users')
      .auth('owner', { type: 'bearer' })
      .send(validBody);

    expect(res.status).toBe(409);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body.type).toMatch(/#email-unavailable$/);
    expect(res.body).toMatchObject({ title: 'Correo no disponible', status: 409 });
  });

  it('11. POST cuando el actor ya no es dueño activo: 403, sin insertar', async () => {
    repository.lockActiveOwner.mockResolvedValue(false);

    const res = await request(http)
      .post('/v1/users')
      .auth('owner', { type: 'bearer' })
      .send(validBody);

    expect(res.status).toBe(403);
    expect(repository.insert).not.toHaveBeenCalled();
    expect(authRepository.insertAuthEvent).not.toHaveBeenCalled();
    expect(outbox.insertEvent).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>]>([
    ['sin email', { email: undefined }],
    ['email inválido', { email: 'no-es-correo' }],
    ['displayName con puros espacios', { displayName: '   ' }],
    ["role 'admin'", { role: 'admin' }],
    ['con password', { password: 'una-contraseña-elegida' }],
    ['con tenantId', { tenantId: '0193a1b2-0000-7000-8000-0000000000bb' }],
  ])('12. POST %s: 400 sin tocar el repository', async (_label, change) => {
    // Un body válido con UN solo cambio: así el 400 se debe a ese cambio.
    // (undefined desaparece al serializar a JSON: equivale a omitir el campo.)
    const res = await request(http)
      .post('/v1/users')
      .auth('owner', { type: 'bearer' })
      .send({ ...validBody, ...change });

    expect(res.status).toBe(400);
    expect(repository.lockActiveOwner).not.toHaveBeenCalled();
    expect(repository.insert).not.toHaveBeenCalled();
  });

  /** Ninguna llamada a los repositories: la petición no pasó del guard o del pipe. */
  const expectRepositoriesUntouched = () => {
    for (const mock of [...Object.values(repository), ...Object.values(authRepository)]) {
      expect(mock).not.toHaveBeenCalled();
    }
    expect(outbox.insertEvent).not.toHaveBeenCalled();
  };

  /** La fila del propio dueño (OWNER_ID), como la regresaría la base. */
  const ownerRow = { ...row, id: OWNER_ID, role: 'owner' } as UserRow;

  describe('PATCH /v1/users/:id', () => {
    it('13. seller: 403, sin llamar al repository', async () => {
      const res = await request(http)
        .patch(`/v1/users/${USER_ID}`)
        .auth('seller', { type: 'bearer' })
        .send({ status: 'disabled' });

      expect(res.status).toBe(403);
      expectRepositoriesUntouched();
    });

    it("14. baja válida: 200 con exactamente los 7 campos del contrato; revoca con 'user_disabled'", async () => {
      const res = await request(http)
        .patch(`/v1/users/${USER_ID}`)
        .auth('owner', { type: 'bearer' })
        .send({ status: 'disabled' });

      expect(res.status).toBe(200);
      // toEqual exacto: ni password_hash ni failed_login_count, aunque la fila los traiga.
      expect(res.body).toEqual({ ...userResponse, status: 'disabled' });
      expect(repository.update).toHaveBeenCalledWith(mockTrx, TENANT_ID, USER_ID, {
        displayName: undefined,
        role: undefined,
        status: 'disabled',
      });
      expect(authRepository.revokeAllUserSessions).toHaveBeenCalledWith(
        mockTrx,
        USER_ID,
        'user_disabled',
      );
    });

    it.each<[string, Record<string, unknown>]>([
      ['{}', {}],
      ['role null', { role: null }],
      ['status null', { status: null }],
      ['displayName con puros espacios', { displayName: '   ' }],
      ["role 'admin'", { role: 'admin' }],
      ["status 'otro'", { status: 'otro' }],
      ['email junto a un displayName válido', { displayName: 'Ana', email: 'ana@tienda-ejemplo.mx' }],
      [
        'tenantId junto a un displayName válido',
        { displayName: 'Ana', tenantId: '0193a1b2-0000-7000-8000-0000000000bb' },
      ],
    ])('15. PATCH %s: 400 sin tocar el repository', async (_label, body) => {
      // Los dos últimos llevan un displayName válido: así el 400 solo puede
      // venir de forbidNonWhitelisted, no de un PATCH vacío.
      const res = await request(http)
        .patch(`/v1/users/${USER_ID}`)
        .auth('owner', { type: 'bearer' })
        .send(body);

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expectRepositoriesUntouched();
    });

    it("16. el dueño con su propio id en MAYÚSCULAS y status 'disabled': 422 #cannot-modify-self, sin UPDATE", async () => {
      const upperId = OWNER_ID.toUpperCase();
      // Sin letras en el id, toUpperCase no cambiaría nada.
      expect(upperId).not.toBe(OWNER_ID);
      repository.findByIdForUpdate.mockResolvedValue(ownerRow);

      const res = await request(http)
        .patch(`/v1/users/${upperId}`)
        .auth('owner', { type: 'bearer' })
        .send({ status: 'disabled' });

      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.body.type).toMatch(/#cannot-modify-self$/);
      expect(res.body).toMatchObject({
        title: 'Operación no permitida sobre uno mismo',
        status: 422,
      });
      // ParseUUIDPipe acepta mayúsculas: el id llega así hasta la base.
      expect(repository.findByIdForUpdate).toHaveBeenCalledWith(mockTrx, TENANT_ID, upperId);
      expect(repository.update).not.toHaveBeenCalled();
      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
    });

    it('17. usuario inexistente: 404', async () => {
      repository.findByIdForUpdate.mockResolvedValue(undefined);

      const res = await request(http)
        .patch('/v1/users/0193a1b2-0000-7000-8000-0000000000ff')
        .auth('owner', { type: 'bearer' })
        .send({ displayName: 'Otro nombre' });

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ type: 'about:blank', title: 'Not Found', status: 404 });
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('18. lockActiveOwner regresa false: 403, sin UPDATE', async () => {
      repository.lockActiveOwner.mockResolvedValue(false);

      const res = await request(http)
        .patch(`/v1/users/${USER_ID}`)
        .auth('owner', { type: 'bearer' })
        .send({ status: 'disabled' });

      expect(res.status).toBe(403);
      expect(repository.update).not.toHaveBeenCalled();
      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
      expect(outbox.insertEvent).not.toHaveBeenCalled();
    });
  });

  describe('POST /v1/users/:id/revoke-sessions y /reset-password', () => {
    it('19. revoke-sessions: 204 con cuerpo vacío', async () => {
      const res = await request(http)
        .post(`/v1/users/${USER_ID}/revoke-sessions`)
        .auth('owner', { type: 'bearer' });

      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      expect(authRepository.revokeAllUserSessions).toHaveBeenCalledWith(
        mockTrx,
        USER_ID,
        'admin_revoked',
      );
    });

    it('20. reset-password: 200, no-store y exactamente { temporaryPassword } de 24 caracteres base64url', async () => {
      const res = await request(http)
        .post(`/v1/users/${USER_ID}/reset-password`)
        .auth('owner', { type: 'bearer' });

      // 200 y no 201: @HttpCode, porque no se crea un recurso.
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        temporaryPassword: expect.stringMatching(/^[A-Za-z0-9_-]{24}$/),
      });
      expect(authRepository.updatePassword).toHaveBeenCalledWith(
        mockTrx,
        USER_ID,
        expect.stringMatching(/^\$argon2id\$/), // el hash, nunca la contraseña
      );
    });

    it('21. reset-password sobre uno mismo: 422 #cannot-modify-self, sin updatePassword', async () => {
      repository.findByIdForUpdate.mockResolvedValue(ownerRow);

      const res = await request(http)
        .post(`/v1/users/${OWNER_ID}/reset-password`)
        .auth('owner', { type: 'bearer' });

      expect(res.status).toBe(422);
      expect(res.body.type).toMatch(/#cannot-modify-self$/);
      expect(authRepository.updatePassword).not.toHaveBeenCalled();
      expect(authRepository.revokeAllUserSessions).not.toHaveBeenCalled();
    });

    it.each([['revoke-sessions'], ['reset-password']])(
      '22. POST /v1/users/123/%s (id que no es UUID): 400',
      async (action) => {
        const res = await request(http)
          .post(`/v1/users/123/${action}`)
          .auth('owner', { type: 'bearer' });

        expect(res.status).toBe(400);
        expectRepositoriesUntouched();
      },
    );

    it.each([['revoke-sessions'], ['reset-password']])(
      '23. POST /:id/%s con seller: 403, sin llamar al repository',
      async (action) => {
        const res = await request(http)
          .post(`/v1/users/${USER_ID}/${action}`)
          .auth('seller', { type: 'bearer' });

        expect(res.status).toBe(403);
        expectRepositoriesUntouched();
      },
    );
  });
});
