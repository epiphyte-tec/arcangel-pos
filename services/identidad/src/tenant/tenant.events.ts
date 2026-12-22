import type { InsertOutboxEventData } from '../outbox/outbox.repository';
import type { TenantRow } from './tenant.repository';

/**
 * Evento TenantUpdated: lleva el estado COMPLETO de la tienda, no solo lo que
 * cambió. Los consumidores (Reportes necesita la zona horaria para
 * business_date) lo guardan tal cual y no tienen que consultar a Identidad.
 *
 * Función pura: el alta (onboarding) y la edición (PATCH /v1/tenant) arman
 * el mismo payload, y se prueba sin base ni Nest.
 */
export function tenantUpdatedEvent(tenant: TenantRow, occurredAt: Date): InsertOutboxEventData {
  return {
    tenantId: tenant.id,
    eventType: 'TenantUpdated',
    payload: {
      tenantId: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      timezone: tenant.timezone,
      currency: tenant.currency,
      status: tenant.status,
      updatedAt: occurredAt.toISOString(),
    },
  };
}
