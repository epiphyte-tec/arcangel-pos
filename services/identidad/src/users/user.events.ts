import type { UserRole, UserStatus } from '../database/db.types';
import type { InsertOutboxEventData } from '../outbox/outbox.repository';

export interface UserEventData {
  id: string;
  tenantId: string;
  displayName: string;
  role: UserRole;
}

/**
 * Evento UserCreated: lo que otros servicios necesitan para mostrar al
 * usuario (Reportes: quién hizo cada venta).
 *
 * Sin correo, a propósito: es un dato personal y un identificador de login.
 * Los eventos se copian a otros servicios y se guardan; ahí no hay RLS de
 * Identidad ni forma de borrarlo después. El nombre visible basta para
 * mostrar; el correo se consulta a Identidad si algún día hace falta.
 *
 * Función pura: el alta de tiendas (onboarding) y el alta de usuarios arman
 * el mismo payload, y se prueba sin base ni Nest.
 */
export function userCreatedEvent(user: UserEventData, occurredAt: Date): InsertOutboxEventData {
  return {
    tenantId: user.tenantId,
    eventType: 'UserCreated',
    payload: {
      userId: user.id,
      tenantId: user.tenantId,
      displayName: user.displayName,
      role: user.role,
      updatedAt: occurredAt.toISOString(),
    },
  };
}

export interface UserUpdatedEventData extends UserEventData {
  status: UserStatus;
}

/**
 * Evento UserUpdated: el estado COMPLETO del usuario después del cambio, no
 * solo los campos modificados. Así el consumidor reemplaza su copia sin
 * leer la anterior, y si recibe eventos repetidos o fuera de orden, cada uno
 * se basta solo (gana el de updatedAt más reciente).
 *
 * Sin correo, por la misma razón que UserCreated.
 */
export function userUpdatedEvent(user: UserUpdatedEventData, occurredAt: Date): InsertOutboxEventData {
  return {
    tenantId: user.tenantId,
    eventType: 'UserUpdated',
    payload: {
      userId: user.id,
      tenantId: user.tenantId,
      displayName: user.displayName,
      role: user.role,
      status: user.status,
      updatedAt: occurredAt.toISOString(),
    },
  };
}
