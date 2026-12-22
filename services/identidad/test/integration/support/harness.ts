import { randomBytes, randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { PasswordHasher } from '../../../src/auth/password-hasher.service';
import type { Database } from '../../../src/database/database';
import type { DB } from '../../../src/database/db.types';
import { OnboardingRepository } from '../../../src/onboarding/onboarding.repository';
import { OnboardingService } from '../../../src/onboarding/onboarding.service';
import { OutboxRepository } from '../../../src/outbox/outbox.repository';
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
      pool: new Pool({ connectionString: TEST_DATABASE_URL, max }),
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
