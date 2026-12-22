import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { PasswordHasher } from '../auth/password-hasher.service';
import { DATABASE, withTenant } from '@arcangel/database';
import type { Database } from '../database/database';
import { OutboxRepository } from '../outbox/outbox.repository';
import { tenantUpdatedEvent } from '../tenant/tenant.events';
import { OnboardingRepository } from './onboarding.repository';

export interface CreateTenantWithOwnerInput {
  tenantId?: string;
  tenantName: string;
  slug: string;
  ownerEmail: string;
  ownerName: string;
  password: string;
}

export interface CreateTenantWithOwnerResult {
  tenantId: string;
  userId: string;
  email: string;
}

export type OnboardingConflictField = 'tenantId' | 'slug' | 'email';

/**
 * Error de dominio (no HTTP): el slug de la tienda o el correo ya existen.
 * Quien llame decide cómo presentarlo (409 en un controller, mensaje en un script).
 */
export class OnboardingConflictError extends Error {
  constructor(
    readonly field: OnboardingConflictField | 'unknown',
    message: string,
  ) {
    super(message);
    this.name = 'OnboardingConflictError';
  }
}

const UNIQUE_VIOLATION = '23505';

// Nombres de las restricciones en la migración create_tenants_users.
// tenants_pkey no está nombrada ahí: es el nombre que Postgres da a la PK por defecto.
const CONFLICT_BY_CONSTRAINT: Record<string, OnboardingConflictField> = {
  tenants_pkey: 'tenantId',
  tenants_slug_uq: 'slug',
  users_email_uq: 'email',
};

// Un mensaje por campo: para un caso nuevo basta con agregar una entrada aquí
// y otra en CONFLICT_BY_CONSTRAINT.
const CONFLICT_MESSAGES: Record<
  OnboardingConflictField | 'unknown',
  (values: { tenantId: string; slug: string; email: string }) => string
> = {
  tenantId: ({ tenantId }) => `Ya existe una tienda con el ID "${tenantId}".`,
  slug: ({ slug }) => `Ya existe una tienda con el slug "${slug}".`,
  email: ({ email }) => `Ya existe un usuario con el correo "${email}".`,
  unknown: () => 'El ID o el slug de la tienda, o el correo del usuario, ya existen.',
};

function isUniqueViolation(error: unknown): error is { code: string; constraint?: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

@Injectable()
export class OnboardingService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly repository: OnboardingRepository,
    private readonly outbox: OutboxRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async createTenantWithOwner(input: CreateTenantWithOwnerInput): Promise<CreateTenantWithOwnerResult> {
    const tenantId = input.tenantId ?? randomUUID();
    const userId = randomUUID();
    const email = input.ownerEmail.trim().toLowerCase();

    // Argon2 tarda a propósito (~decenas de ms y 19 MiB de RAM). Se calcula
    // ANTES de abrir la transacción para no tener una conexión del pool
    // ocupada (y una transacción abierta) mientras tanto.
    const passwordHash = await this.passwordHasher.hash(input.password);

    try {
      await withTenant(this.db, tenantId, async (trx) => {
        const tenant = await this.repository.insertTenant(trx, {
          id: tenantId,
          name: input.tenantName,
          slug: input.slug,
        });

        await this.repository.insertUser(trx, {
          id: userId,
          tenantId,
          email,
          displayName: input.ownerName,
          passwordHash,
          role: 'owner',
        });

        // Outbox: los eventos se confirman en la misma transacción que los datos.
        // Nunca incluyen el hash de la contraseña (docs/api/01-identidad.md).
        // Un solo instante para los dos eventos: describen el mismo cambio.
        const occurredAt = new Date();

        await this.outbox.insertEvent(
          trx,
          tenantUpdatedEvent(
            {
              id: tenantId,
              name: input.tenantName,
              slug: input.slug,
              // timezone, currency y status: los DEFAULT que asignó la base.
              timezone: tenant.timezone,
              currency: tenant.currency,
              status: tenant.status,
            },
            occurredAt,
          ),
        );

        await this.outbox.insertEvent(trx, {
          tenantId,
          eventType: 'UserCreated',
          payload: {
            userId,
            tenantId,
            displayName: input.ownerName,
            role: 'owner',
            updatedAt: occurredAt.toISOString(),
          },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const field = CONFLICT_BY_CONSTRAINT[error.constraint ?? ''] ?? 'unknown';
        const message = CONFLICT_MESSAGES[field]({ tenantId, slug: input.slug, email });
        throw new OnboardingConflictError(field, message);
      }
      throw error;
    }

    return { tenantId, userId, email };
  }
}
