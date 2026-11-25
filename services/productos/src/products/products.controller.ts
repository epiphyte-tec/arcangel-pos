import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

@ApiTags('products')
@ApiBearerAuth()
@Controller({ path: 'products', version: '1' })
export class ProductsController {
  // DUMMY: datos fijos hasta conectar la base de datos.
  // La forma de la respuesta sigue docs/api/02-productos.md
  @Get()
  list() {
    return {
      items: [
        {
          id: '0b6f1d2e-3c4a-4f5b-8a9c-1d2e3f4a5b6c',
          sku: 'HAS-ML-001',
          name: 'Spider-Man',
          brandName: 'Hasbro',
          productLineName: 'Marvel Legends',
          listPrice: '800.00',
          isActive: true,
          stock: [
            { locationId: '5c1a9e7b-2d3f-4a6b-9c8d-7e6f5a4b3c2d', locationName: 'Bodega', quantity: 3 },
            { locationId: '8d2b0f8c-3e4a-4b7c-8d9e-0f1a2b3c4d5e', locationName: 'Tienda', quantity: 2 },
          ],
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
    };
  }
}
