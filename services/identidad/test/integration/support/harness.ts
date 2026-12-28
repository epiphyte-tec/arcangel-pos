import { randomBytes, randomUUID } from 'node:crypto';
import { OutboxRepository, withTenant } from '@arcangel/database';
import { createTestDatabase } from '@arcangel/testing';
import { ConfigService } from '@nestjs/config';
import { AuthRepository } from '../../../src/auth/auth.repository';
import { AuthService } from '../../../src/auth/auth.service';
import { PasswordHasher } from '../../../src/auth/password-hasher.service';
import { SessionsService } from '../../../src/auth/sessions.service';
import {
  TokenService,
  type AccessTokenClaims,
  type IssuedAccessToken,
} from '../../../src/auth/token.service';
import type { Database } from '../../../src/database/database';
import type { DB } from '../../../src/database/db.types';
import type { SigningKeysService } from '../../../src/keys/signing-keys.service';
import { OnboardingRepository } from '../../../src/onboarding/onboarding.repository';
import { OnboardingService } from '../../../src/onboarding/onboarding.service';
import { UsersRepository } from '../../../src/users/users.repository';
import { UsersService } from '../../../src/users/users.service';
import { TEST_DATABASE_URL } from './test-database-url';

export interface TestTenant {
  tenantId: string;
  userId: string;
  email: string;
  /** Contraseña en claro del dueño, para iniciar sesión en la prueba. */
  password: string;
}

/**
 * Kysely contra la base de prueba de Identidad (createTestDatabase de
 * @arcangel/testing, con el tipo DB del servicio). `max` es el tamaño del
 * pool: las pruebas de concurrencia necesitan una conexión por transacción
 * simultánea. Quien la crea la cierra con `await db.destroy()` en afterAll.
 */
export function createTestDb(max?: number): Database {
  return createTestDatabase<DB>(TEST_DATABASE_URL, max);
}

/**
 * Da de alta una tienda con su dueño usando el OnboardingService REAL: sus
 * repositories, el outbox y Argon2 de verdad. Así los datos de la prueba
 * nacen por el mismo camino que en producción (CLI create-owner), no con
 * INSERTs a mano que podrían saltarse una regla.
 *
 * Cada prueba crea su propia tienda, con slug y correo únicos (randomUUID).
 * Por eso no hace falta limpiar la base antes o después, ni importa el orden
 * en que corran las pruebas: ninguna ve los datos de otra (RLS por tienda).
 */
export async function createTestTenant(db: Database): Promise<TestTenant> {
  const id = randomUUID();
  // Aleatoria y desechable: solo vive en la memoria de la prueba.
  const password = randomBytes(18).toString('base64url');

  const service = new OnboardingService(
    db,
    new OnboardingRepository(),
    new OutboxRepository(),
    new PasswordHasher(),
  );

  const result = await service.createTenantWithOwner({
    tenantName: `Tienda de prueba ${id}`,
    slug: `test-${id}`, // cumple tenants_slug_format_ck: minúsculas, números y guiones
    ownerEmail: `owner-${id}@arcangel.test`,
    ownerName: 'Dueño de prueba',
    password,
  });

  return {
    tenantId: result.tenantId,
    userId: result.userId,
    email: result.email,
    password,
  };
}

/**
 * TokenService real, salvo la firma del JWT: issueAccessToken regresa un
 * valor fijo, así no hace falta la llave RSA (SigningKeysService). El resto
 * (createRefreshToken, hashRefreshToken) es el código de producción.
 */
class UnsignedTokenService extends TokenService {
  constructor() {
    // issueAccessToken es lo único que usa signingKeys, y se reemplaza abajo.
    super(undefined as unknown as SigningKeysService, new ConfigService({}));
  }

  override issueAccessToken(_claims: AccessTokenClaims): Promise<IssuedAccessToken> {
    return Promise.resolve({ token: 'access-token-de-prueba', expiresIn: 900 });
  }
}

export interface ServiceOverrides {
  authRepository?: AuthRepository;
  usersRepository?: UsersRepository;
  outbox?: OutboxRepository;
  passwordHasher?: PasswordHasher;
}

export interface TestServices {
  auth: AuthService;
  sessions: SessionsService;
  users: UsersService;
}

/**
 * AuthService, SessionsService y UsersService REALES contra la base de
 * prueba, armados a mano (sin Nest). Cada dependencia se puede reemplazar,
 * típicamente por una subclase del repository real que espera una compuerta
 * en un punto exacto. Los tres comparten las mismas instancias.
 *
 * Es async porque AuthService calcula su hash señuelo en onModuleInit (lo que
 * Nest haría al arrancar).
 */
export async function createServices(
  db: Database,
  overrides: ServiceOverrides = {},
): Promise<TestServices> {
  const authRepository = overrides.authRepository ?? new AuthRepository();
  const usersRepository = overrides.usersRepository ?? new UsersRepository();
  const outbox = overrides.outbox ?? new OutboxRepository();
  const passwordHasher = overrides.passwordHasher ?? new PasswordHasher();
  const tokens = new UnsignedTokenService();

  const auth = new AuthService(db, authRepository, passwordHasher, tokens);
  await auth.onModuleInit();

  return {
    auth,
    sessions: new SessionsService(db, authRepository, tokens),
    users: new UsersService(db, usersRepository, authRepository, outbox, passwordHasher),
  };
}

/**
 * Sesiones vivas del usuario: refresh tokens sin usar y sin revocar. Se lee
 * con withTenant, como lo haría la aplicación (RLS activa).
 */
export async function countLiveSessions(
  db: Database,
  tenantId: string,
  userId: string,
): Promise<number> {
  const { total } = await withTenant(db, tenantId, (trx) =>
    trx
      .selectFrom('refresh_tokens')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('tenant_id', '=', tenantId)
      .where('user_id', '=', userId)
      .where('used_at', 'is', null)
      .where('revoked_at', 'is', null)
      .executeTakeFirstOrThrow(),
  );
  return Number(total);
}
