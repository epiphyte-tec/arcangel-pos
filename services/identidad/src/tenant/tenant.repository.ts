import { Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { DB, TenantStatus } from '../database/db.types';

export interface TenantRow {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  status: TenantStatus;
}

/**
 * Lo único que la API permite editar de la tienda. slug, currency y status
 * no están aquí a propósito: el slug forma parte de URLs, la moneda cambia
 * el significado de todos los importes guardados y el status es una decisión
 * administrativa, no del dueño.
 */
export interface TenantChanges {
  name?: string;
  timezone?: string;
}

// Las mismas columnas en la lectura y en el RETURNING del update: TenantRow
// tiene una sola definición de "qué es una tienda" en este repository.
const TENANT_COLUMNS = ['id', 'name', 'slug', 'timezone', 'currency', 'status'] as const;

/**
 * Lecturas y escrituras de la tienda. No abre transacciones: el service las
 * abre con `withTenant` y pasa `trx`, para que el cambio y su evento en el
 * outbox se confirmen o se deshagan juntos.
 */
@Injectable()
export class TenantRepository {
  findById(trx: Transaction<DB>, tenantId: string): Promise<TenantRow | undefined> {
    return trx
      .selectFrom('tenants')
      .select(TENANT_COLUMNS)
      // Filtro explícito además de RLS (defensa en profundidad): si la
      // política faltara o estuviera mal, la consulta no devolvería otra tienda.
      .where('id', '=', tenantId)
      .executeTakeFirst();
  }

  /**
   * Aplica los cambios y regresa la tienda tal como quedó.
   * `changes` debe traer al menos un campo: el service lo valida antes
   * (EmptyTenantUpdateError); un SET vacío no es SQL válido.
   */
  async update(trx: Transaction<DB>, tenantId: string, changes: TenantChanges): Promise<TenantRow> {
    const row = await trx
      .updateTable('tenants')
      // Campo por campo y no `.set(changes)`: si TenantChanges (o el objeto
      // que llegue en runtime) trajera más propiedades, como slug o status,
      // no llegarían al UPDATE. Kysely omite las que valen undefined, así que
      // solo se escribe lo que se envió.
      .set({
        name: changes.name,
        timezone: changes.timezone,
      })
      .where('id', '=', tenantId)
      .returning(TENANT_COLUMNS)
      .executeTakeFirst();

    // 0 filas: la tienda no existe o RLS la ocultó (tenant del token distinto
    // del que se actualiza). Es un error de programación, no del cliente.
    if (!row) {
      throw new Error(`TenantRepository.update: 0 filas actualizadas (tenant ${tenantId}).`);
    }
    return row;
  }
}
