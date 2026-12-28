import { Injectable } from '@nestjs/common';
import type { Generated, Transaction } from 'kysely';

// Tipos JSON con la misma forma que genera kysely-codegen en el db.types.ts de
// cada servicio. El paquete no puede importar los tipos de un servicio, así
// que declara los suyos; como son estructurales, un JsonObject de Identidad y
// uno de aquí son intercambiables.
export type JsonPrimitive = boolean | number | string | null;

export type JsonValue = JsonArray | JsonObject | JsonPrimitive;

export type JsonArray = JsonValue[];

export type JsonObject = {
  [x: string]: JsonValue | undefined;
};

/**
 * Lo mínimo que el paquete necesita saber del esquema de un servicio: que
 * tiene una tabla `outbox` con estas columnas. El DB de cada servicio
 * (generado por kysely-codegen) tiene esta tabla y muchas más; con
 * `DB extends OutboxDatabase`, TypeScript comprueba que de verdad la tenga.
 */
export interface OutboxDatabase {
  outbox: {
    id: Generated<string>;
    tenant_id: string;
    event_type: string;
    payload: JsonValue;
  };
}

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
  async insertEvent<DB extends OutboxDatabase>(
    trx: Transaction<DB>,
    data: InsertOutboxEventData,
  ): Promise<void> {
    // Conversión segura: la restricción `DB extends OutboxDatabase` ya
    // garantiza que el esquema tiene la tabla `outbox` con estas columnas.
    // Kysely no lo deduce solo: dentro de un método genérico, DB es un tipo
    // abierto, y sus tipos de consulta (nombres de tabla como llaves de DB,
    // columnas "insertables" calculadas con tipos condicionales) no se pueden
    // resolver hasta conocer el DB concreto. Viendo la transacción como
    // Transaction<OutboxDatabase>, la consulta se tipa contra un esquema fijo.
    // Pasa por `unknown` porque un `as` directo tampoco compila (TS2352): por
    // la misma razón, TypeScript no puede comparar los dos tipos.
    const outboxTrx = trx as unknown as Transaction<OutboxDatabase>;

    await outboxTrx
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
