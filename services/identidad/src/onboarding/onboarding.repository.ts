import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { DB, JsonObject, TenantStatus, UserRole } from '../database/db.types';

export interface InsertTenantData {
  id: string;
  name: string;
  slug: string;
}

/** Valores que la base asigna por defecto al crear la tienda. */
export interface InsertedTenantDefaults {
  timezone: string;
  currency: string;
  status: TenantStatus;
}

export interface InsertUserData {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  passwordHash: string;
  role: UserRole;
}

export interface InsertOutboxEventData {
  tenantId: string;
  eventType: string;
  payload: JsonObject;
}

/**
 * Escrituras del alta de una tienda (tenant + usuario dueño + evento).
 * No abre transacciones: el service las abre con `withTenant` y pasa `trx`,
 * para que las tres inserciones se confirmen o se deshagan juntas (outbox).
 */
@Injectable()
export class OnboardingRepository {
  insertTenant(trx: Transaction<DB>, data: InsertTenantData): Promise<InsertedTenantDefaults> {
    // timezone, currency y status tienen DEFAULT en la migración de tenants.
    // Los leemos de la base con RETURNING en lugar de repetirlos en el código:
    // así la migración sigue siendo la única fuente de verdad (ADR-0004).
    return trx
      .insertInto('tenants')
      .values({
        id: data.id,
        name: data.name,
        slug: data.slug,
      })
      .returning(['timezone', 'currency', 'status'])
      .executeTakeFirstOrThrow();
  }

  async insertUser(trx: Transaction<DB>, data: InsertUserData): Promise<void> {
    await trx
      .insertInto('users')
      .values({
        id: data.id,
        tenant_id: data.tenantId,
        email: data.email,
        display_name: data.displayName,
        password_hash: data.passwordHash,
        role: data.role,
      })
      .execute();
  }

  async insertOutboxEvent(trx: Transaction<DB>, data: InsertOutboxEventData): Promise<void> {
    await trx
      .insertInto('outbox')
      .values({
        tenant_id: data.tenantId,
        event_type: data.eventType,
        // Serializamos explícitamente: node-postgres convierte los arrays de JS
        // en arrays de Postgres ({...}), no en JSON. Con un string, Postgres
        // hace el cast a jsonb sin ambigüedad.
        payload: JSON.stringify(data.payload),
      })
      .execute();
  }
}
