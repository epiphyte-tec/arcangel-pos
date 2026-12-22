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
import { configureApp } from '../configure-app';
import { SigningKeysService } from '../keys/signing-keys.service';
import { OutboxRepository } from '../outbox/outbox.repository';
import { TenantRepository, type TenantRow } from './tenant.repository';

/**
 * Prueba HTTP de /v1/tenant: AppModule real y configureApp (la misma
 * configuración que main.ts), con peticiones de verdad vía supertest.
 *
 * Reales: guards globales (JwtAuthGuard, RolesGuard), ValidationPipe,
 * ProblemDetailsFilter, TenantController y TenantService.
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

const tenant: TenantRow = {
  id: TENANT_ID,
  name: 'Arcángel Toys',
  slug: 'arcangel-toys',
  timezone: 'America/Mexico_City',
  currency: 'MXN',
  status: 'active',
};

/** El "token" es el rol: 'owner' o 'seller'. Cualquier otro es inválido. */
function userFor(token: string): AuthenticatedUser {
  if (token !== 'owner' && token !== 'seller') {
    throw new InvalidAccessTokenError();
  }
  return {
    userId: '0193a1b2-0000-7000-8000-000000000001',
    tenantId: TENANT_ID,
    role: token,
    sessionId: '0193a1b2-0000-7000-8000-0000000000f0',
  };
}

describe('/v1/tenant (HTTP)', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let app: NestExpressApplication;
  let http: App;

  const repository = {
    findById: jest.fn<Promise<TenantRow | undefined>, [unknown, string]>(),
    update: jest.fn<Promise<TenantRow>, [unknown, string, { name?: string; timezone?: string }]>(),
  };
  const outbox = { insertEvent: jest.fn<Promise<void>, [unknown, unknown]>() };

  beforeAll(async () => {
    // Puerto 1: si algo intentara conectarse, fallaría de inmediato.
    process.env.DATABASE_URL = 'postgres://x:x@localhost:1/x';

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AccessTokenVerifier)
      .useValue({ verify: (token: string) => Promise.resolve().then(() => userFor(token)) })
      // Sin onModuleInit: no intenta leer JWT_PRIVATE_KEY_FILE en app.init().
      .overrideProvider(SigningKeysService)
      .useValue({ getJwks: () => ({ keys: [] }) })
      .overrideProvider(TenantRepository)
      .useValue(repository)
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
    repository.findById.mockReset().mockResolvedValue(tenant);
    repository.update.mockReset();
    outbox.insertEvent.mockReset().mockResolvedValue(undefined);
  });

  it('1. GET sin token: 401 en Problem Details con requestId', async () => {
    const res = await request(http).get('/v1/tenant');

    expect(res.status).toBe(401);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ type: 'about:blank', status: 401 });
    expect(res.body.requestId).toEqual(expect.any(String));
    expect(res.headers['x-request-id']).toBe(res.body.requestId);
  });

  it('2. GET con token inválido: 401', async () => {
    const res = await request(http).get('/v1/tenant').auth('falsificado', { type: 'bearer' });

    expect(res.status).toBe(401);
    expect(repository.findById).not.toHaveBeenCalled();
  });

  it('3. GET con seller: 403 en Problem Details, sin llamar al repository', async () => {
    const res = await request(http).get('/v1/tenant').auth('seller', { type: 'bearer' });

    expect(res.status).toBe(403);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      detail: 'No tienes permiso para realizar esta acción.',
    });
    expect(repository.findById).not.toHaveBeenCalled();
  });

  it('4. PATCH de seller con body inválido: 403, no 400 (el guard corre antes que el pipe)', async () => {
    const res = await request(http)
      .patch('/v1/tenant')
      .auth('seller', { type: 'bearer' })
      .send({ name: 123, currency: 'USD' });

    expect(res.status).toBe(403);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('5. GET con owner: 200 con exactamente id, name, slug, timezone y currency', async () => {
    const res = await request(http).get('/v1/tenant').auth('owner', { type: 'bearer' });

    expect(res.status).toBe(200);
    // toEqual con el objeto completo: un campo de más (status) haría fallar.
    expect(res.body).toEqual({
      id: TENANT_ID,
      name: 'Arcángel Toys',
      slug: 'arcangel-toys',
      timezone: 'America/Mexico_City',
      currency: 'MXN',
    });
    // El tenant sale del token, no de la ruta.
    expect(repository.findById).toHaveBeenCalledWith(mockTrx, TENANT_ID);
  });

  it("6. PATCH con ' Nuevo nombre ': 200, nombre sin espacios al repository y un evento", async () => {
    repository.update.mockResolvedValue({ ...tenant, name: 'Nuevo nombre' });

    const res = await request(http)
      .patch('/v1/tenant')
      .auth('owner', { type: 'bearer' })
      .send({ name: ' Nuevo nombre ' });

    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Nuevo nombre');
    expect(repository.update).toHaveBeenCalledWith(mockTrx, TENANT_ID, {
      name: 'Nuevo nombre',
      timezone: undefined,
    });
    expect(outbox.insertEvent).toHaveBeenCalledTimes(1);
    expect(outbox.insertEvent).toHaveBeenCalledWith(
      mockTrx,
      expect.objectContaining({ eventType: 'TenantUpdated', tenantId: TENANT_ID }),
    );
  });

  it.each<[string, Record<string, unknown>]>([
    ['{} (ningún campo)', {}],
    ['name null', { name: null }],
    ['name con puros espacios', { name: '   ' }],
    ['timezone null', { timezone: null }],
    ["timezone '-06:00' (offset)", { timezone: '-06:00' }],
    ["timezone 'Mars/Phobos' (no existe)", { timezone: 'Mars/Phobos' }],
    // Con un name válido al lado: si solo se mandara el campo prohibido y el
    // pipe lo quitara en silencio (whitelist sin forbidNonWhitelisted), el
    // body quedaría {} y el 400 saldría por EmptyTenantUpdateError, no por
    // el rechazo del campo. Así, solo un rechazo explícito da 400.
    ['currency (no editable)', { name: 'Arcángel Toys', currency: 'USD' }],
    ['slug (no editable)', { name: 'Arcángel Toys', slug: 'otro-slug' }],
  ])('7. PATCH %s: 400 sin tocar el repository ni el outbox', async (_label, body) => {
    const res = await request(http)
      .patch('/v1/tenant')
      .auth('owner', { type: 'bearer' })
      .send(body);

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(repository.update).not.toHaveBeenCalled();
    expect(outbox.insertEvent).not.toHaveBeenCalled();
  });
});
