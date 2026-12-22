import { randomBytes, randomUUID } from 'node:crypto';
import { withTenant } from '@arcangel/database';
import { ConfigService } from '@nestjs/config';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';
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
import { OutboxRepository } from '../../../src/outbox/outbox.repository';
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
 * Kysely contra la base de prueba, igual que DatabaseModule pero sin Nest.
 * `max` controla el tamaño del pool: las pruebas de concurrencia necesitan
 * varias conexiones a la vez (una por transacción simultánea).
 * Quien la crea la cierra con `await db.destroy()` en afterAll.
 */
export function createTestDb(max = 10): Database {
  return new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: new Pool({
        connectionString: TEST_DATABASE_URL,
        max,
        // Si una prueba falla con una transacción detenida a la mitad (p. ej.
        // esperando una compuerta que nunca se abre), Postgres cierra esa
        // sesión a los 10 s y suelta sus bloqueos. Sin esto, la conexión
        // quedaría "idle in transaction" para siempre, las demás pruebas
        // esperarían sus bloqueos y Jest se quedaría colgado.
        idle_in_transaction_session_timeout: 10_000,
      }),
    }),
  });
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

export interface Gate {
  /** Abre la compuerta: resuelve `opened`. Llamarla más de una vez no hace nada. */
  open: () => void;
  /** Se resuelve cuando alguien llama a `open()`. */
  opened: Promise<void>;
}

/**
 * Compuerta para detener una transacción a la mitad: el código bajo prueba
 * hace `await gate.opened` (dentro de un repository reemplazado, por ejemplo)
 * y la prueba decide cuándo continúa con `gate.open()`. Así se reproduce un
 * intercalado exacto entre dos transacciones, sin depender del azar.
 */
export function createGate(): Gate {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

const BLOCKED_POLL_MS = 25;
const BLOCKED_TIMEOUT_MS = 5_000;

/**
 * Espera a que alguna sesión de la base de prueba quede bloqueada esperando
 * un lock (pg_stat_activity.wait_event_type = 'Lock').
 *
 * Mejor que un sleep fijo:
 * - no adivina cuánto tarda: regresa en cuanto la otra transacción de verdad
 *   está esperando (unos ms en una máquina rápida, más en CI);
 * - prueba algo: si nadie llega a esperar, lanza un error claro en vez de
 *   seguir como si el bloqueo hubiera ocurrido. Ojo: solo dice que ALGUIEN
 *   espera, no en qué fila. Sin el FOR SHARE del refresh, la operación también
 *   espera (en la fila del token viejo) y aun así deja viva la sesión nueva.
 *   Por eso cada caso comprueba además el resultado final.
 *
 * Necesita una conexión libre en el pool (las otras están ocupadas por las
 * transacciones bajo prueba). Solo ve las sesiones del mismo rol, y eso basta:
 * todas las de la prueba son de identidad_svc.
 */
export async function waitForBlockedQuery(db: Database): Promise<void> {
  const deadline = Date.now() + BLOCKED_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const { rows } = await sql<{ waiting: number }>`
      select count(*)::int as waiting
      from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'
    `.execute(db);
    if (rows[0].waiting > 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, BLOCKED_POLL_MS));
  }
  throw new Error(
    `Ninguna consulta quedó esperando un bloqueo en ${BLOCKED_TIMEOUT_MS} ms: ` +
      'la transacción que debía bloquear no tomó el lock esperado.',
  );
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
