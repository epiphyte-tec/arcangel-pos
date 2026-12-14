import type { AuthenticatedUser } from '@arcangel/auth';
import { ProductsController } from './products.controller';
import type { ProductsService } from './products.service';

type Page = Awaited<ReturnType<ProductsService['listProducts']>>;
type Row = Page['items'][number];

const TENANT_ID = '0193a1b2-0000-7000-8000-0000000000aa';

function buildUser(role: AuthenticatedUser['role']): AuthenticatedUser {
  return {
    userId: '0193a1b2-0000-7000-8000-000000000001',
    tenantId: TENANT_ID,
    role,
    sessionId: '0193a1b2-0000-7000-8000-0000000000f0',
  };
}

function buildRow(overrides: Partial<Row>): Row {
  return {
    id: '0193a1b2-0000-7000-8000-00000000p001',
    sku: 'HAS-ML-001',
    name: 'Figura de ejemplo',
    listPrice: '800.00',
    cost: '520.00',
    isActive: true,
    imageKey: null,
    version: 1,
    brandId: '0193a1b2-0000-7000-8000-00000000b001',
    brandName: 'Marca de ejemplo',
    productLineId: null,
    productLineName: null,
    stock: [],
    ...overrides,
  } as Row;
}

describe('ProductsController.list', () => {
  const query = { limit: 50, offset: 0 };
  let listProducts: jest.Mock<Promise<Page>, Parameters<ProductsService['listProducts']>>;
  let controller: ProductsController;

  beforeEach(() => {
    listProducts = jest.fn().mockResolvedValue({
      items: [
        buildRow({ id: 'p1', cost: '520.00' }),
        buildRow({ id: 'p2', cost: null }), // sin costo registrado
      ],
      total: 2,
      limit: 50,
      offset: 0,
    });
    controller = new ProductsController({
      listProducts,
    } as unknown as ProductsService);
  });

  it('owner: cada item trae cost, incluido null si no hay costo registrado', async () => {
    const page = await controller.list(buildUser('owner'), query);

    expect(page.items.map((item) => item.cost)).toEqual(['520.00', null]);
    // null es un valor real del contrato, no "falta el campo".
    expect('cost' in page.items[1]).toBe(true);
  });

  it('seller: ningún item trae la llave cost', async () => {
    const page = await controller.list(buildUser('seller'), query);

    for (const item of page.items) {
      expect('cost' in item).toBe(false);
    }
    // Lo que de verdad viaja al cliente: el JSON serializado.
    expect(JSON.stringify(page)).not.toContain('"cost"');
  });

  it('pasa al service el tenantId del usuario autenticado', async () => {
    await controller.list(buildUser('seller'), query);

    expect(listProducts).toHaveBeenCalledWith(TENANT_ID, query);
  });
});
