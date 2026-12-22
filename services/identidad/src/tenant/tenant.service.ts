import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, withTenant } from '@arcangel/database';
import type { Database } from '../database/database';
import { OutboxRepository } from '../outbox/outbox.repository';
import { EmptyTenantUpdateError } from './tenant.errors';
import { tenantUpdatedEvent } from './tenant.events';
import { TenantRepository, type TenantChanges, type TenantRow } from './tenant.repository';

@Injectable()
export class TenantService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly repository: TenantRepository,
    private readonly outbox: OutboxRepository,
  ) {}

  /**
   * La tienda del token. El tenant sale del JWT (ADR-0002), nunca de la URL.
   */
  async getTenant(tenantId: string): Promise<TenantRow> {
    const tenant = await withTenant(this.db, tenantId, (trx) =>
      this.repository.findById(trx, tenantId),
    );

    // Las tiendas no se borran: un token válido cuya tienda no existe (o que
    // RLS no deja ver) es una falla nuestra, no del cliente. Error genérico
    // → 500 y queda en los logs; no un 404 que parezca un dato del cliente.
    if (!tenant) {
      throw new Error(`TenantService.getTenant: no existe la tienda ${tenantId} del token.`);
    }
    return tenant;
  }

  /**
   * Edita la tienda y publica TenantUpdated con su estado completo, en la
   * misma transacción (outbox): o se confirman los dos, o ninguno.
   */
  async updateTenant(tenantId: string, changes: TenantChanges): Promise<TenantRow> {
    // Se compara con undefined y no con Object.keys(changes).length: con
    // target ES2023, las propiedades declaradas en una clase (el DTO) existen
    // como llaves aunque no vengan en el body (valen undefined), así que
    // Object.keys nunca daría 0.
    // Se valida antes de abrir la transacción: no hay nada que escribir, y un
    // SET vacío ni siquiera es SQL válido.
    if (changes.name === undefined && changes.timezone === undefined) {
      throw new EmptyTenantUpdateError();
    }

    return withTenant(this.db, tenantId, async (trx) => {
      const tenant = await this.repository.update(trx, tenantId, changes);

      // La fecha del evento se toma AQUÍ, después del UPDATE, y no del
      // updated_at de la fila. El trigger usa now(), que en Postgres es la hora
      // de INICIO de la transacción, no la del UPDATE. Con dos ediciones
      // simultáneas, la transacción que empezó primero puede quedarse esperando
      // el bloqueo de la fila y aplicar su cambio al final, con la fecha más
      // vieja. Reportes descarta los eventos más viejos que el último que vio,
      // así que tiraría justo el estado final.
      // Después del UPDATE ya tenemos el bloqueo de la fila hasta el commit:
      // quien la edite después tendrá que esperar, y su fecha será posterior.
      // Así el orden de las fechas sigue el orden real de los cambios.
      const occurredAt = new Date();
      await this.outbox.insertEvent(trx, tenantUpdatedEvent(tenant, occurredAt));

      return tenant;
    });
  }
}
