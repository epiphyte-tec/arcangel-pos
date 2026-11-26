import { Injectable } from '@nestjs/common';
import { ExpressionBuilder, Transaction } from 'kysely';
import { jsonArrayFrom } from 'kysely/helpers/postgres';
import type { DB } from '../database/db.types';

export interface ListProductsFilter {
  limit: number;
  offset: number;
  search?: string;
}

export type CountProductsFilter = Pick<ListProductsFilter, 'search'>;

/**
 * Filtros comunes a list() y count(), para que el total de la paginación
 * siempre corresponda exactamente a las filas listadas.
 */
function productFilters(tenantId: string, search?: string) {
  return (eb: ExpressionBuilder<DB, 'products'>) => {
    // tenant_id explícito además de RLS: defensa en profundidad.
    const conditions = [eb('products.tenant_id', '=', tenantId)];

    if (search) {
      // Escapa los comodines de LIKE para que "50%" busque el texto literal.
      // El valor viaja como parámetro ($n), nunca concatenado en el SQL.
      const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      conditions.push(
        eb.or([
          eb('products.sku', 'ilike', pattern),
          eb('products.name', 'ilike', pattern),
        ]),
      );
    }

    return eb.and(conditions);
  };
}

@Injectable()
export class ProductsRepository {
  list(trx: Transaction<DB>, tenantId: string, filter: ListProductsFilter) {
    return trx
      .selectFrom('products')
      .innerJoin('brands', 'brands.id', 'products.brand_id')
      .leftJoin('product_lines', 'product_lines.id', 'products.product_line_id')
      .where(productFilters(tenantId, filter.search))
      .select((eb) => [
        'products.id',
        'products.sku',
        'products.name',
        'products.list_price as listPrice',
        'products.cost',
        'products.is_active as isActive',
        'products.image_key as imageKey',
        'products.version',
        'brands.id as brandId',
        'brands.name as brandName',
        'product_lines.id as productLineId',
        'product_lines.name as productLineName',
        jsonArrayFrom(
          eb
            .selectFrom('stock_levels')
            .innerJoin('locations', 'locations.id', 'stock_levels.location_id')
            .whereRef('stock_levels.product_id', '=', 'products.id')
            .select([
              'stock_levels.location_id as locationId',
              'locations.name as locationName',
              'stock_levels.quantity',
            ])
            .orderBy('locations.name'),
        ).as('stock'),
      ])
      .orderBy('products.name')
      .orderBy('products.id') // desempate: paginación estable si hay nombres repetidos
      .limit(filter.limit)
      .offset(filter.offset)
      .execute();
  }

  async count(trx: Transaction<DB>, tenantId: string, filter: CountProductsFilter): Promise<number> {
    const { total } = await trx
      .selectFrom('products')
      .where(productFilters(tenantId, filter.search))
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();

    // count(*) es bigint y pg lo entrega como string; un conteo de productos cabe en number.
    return Number(total);
  }
}
