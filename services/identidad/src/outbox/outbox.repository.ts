import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { DB, JsonObject } from '../database/db.types';

export interface InsertOutboxEventData {
  tenantId: string;
  eventType: string;
  payload: JsonObject;
}

/**
 * Escritura de eventos en la tabla `outbox` (patrón outbox).
 *
 * Recibe `trx` y NO abre transacciones ni inyecta DATABASE: el evento debe
 * confirmarse o deshacerse junto con el cambio que describe. Quien lo usa
 * (un service, dentro de `withTenant`) pasa la misma transacción con la que
 * escribe los datos; así nunca queda un evento de un cambio que se deshizo,
 * ni un cambio confirmado sin su evento.
 */
@Injectable()
export class OutboxRepository {
  async insertEvent(trx: Transaction<DB>, data: InsertOutboxEventData): Promise<void> {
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
