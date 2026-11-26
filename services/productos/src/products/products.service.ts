import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database } from '../database/database.module';
import { withTenant } from '../database/tenant-transaction';
import { ProductsRepository, type ListProductsFilter } from './products.repository';

@Injectable()
export class ProductsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly repository: ProductsRepository,
  ) {}

  /**
   * Página de productos y el total que coincide con el filtro.
   * Ambas consultas van en la misma transacción para que compartan el tenant (RLS)
   * y usen una sola conexión del pool. Con READ COMMITTED (el default de Postgres)
   * cada consulta ve lo confirmado al iniciar ella; para un listado es aceptable.
   */
  async listProducts(tenantId: string, query: ListProductsFilter) {
    return withTenant(this.db, tenantId, async (trx) => {
      // Secuenciales, no Promise.all: una transacción usa UNA conexión, y una
      // conexión de Postgres ejecuta una consulta a la vez.
      const items = await this.repository.list(trx, tenantId, query);
      const total = await this.repository.count(trx, tenantId, { search: query.search });

      return { items, total, limit: query.limit, offset: query.offset };
    });
  }
}
