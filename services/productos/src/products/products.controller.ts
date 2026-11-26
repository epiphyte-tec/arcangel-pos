import { Controller, Get, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ListProductsQuery } from './dto/list-products.query';
import { ProductListItemDto, ProductListResponseDto } from './dto/product-list.response';
import { ProductsService } from './products.service';

@ApiTags('products')
@ApiBearerAuth()
@Controller({ path: 'products', version: '1' })
export class ProductsController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly configService: ConfigService,
  ) {}

  @Get()
  @ApiOkResponse({ type: ProductListResponseDto })
  async list(@Query() query: ListProductsQuery): Promise<ProductListResponseDto> {
    // TODO(identidad): reemplazar por el tenant del JWT.
    const tenantId = this.configService.getOrThrow<string>('DEV_TENANT_ID');

    const page = await this.productsService.listProducts(tenantId, query);

    return {
      ...page,
      // Lista explícita de campos (allow-list): una columna nueva en la consulta
      // no aparece en la API hasta que alguien la agregue aquí a propósito.
      // Fuera quedan cost (solo owner), imageKey y version.
      items: page.items.map(
        (p): ProductListItemDto => ({
          id: p.id,
          sku: p.sku,
          name: p.name,
          brandId: p.brandId,
          brandName: p.brandName,
          productLineId: p.productLineId,
          productLineName: p.productLineName,
          listPrice: p.listPrice,
          isActive: p.isActive,
          stock: p.stock,
        }),
      ),
    };
  }
}
