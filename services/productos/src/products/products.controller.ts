import { CurrentUser, type AuthenticatedUser } from '@arcangel/auth';
import { ApiProblemResponse } from '@arcangel/problem-details';
import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ListProductsQuery } from './dto/list-products.query';
import { ProductListItemDto, ProductListResponseDto } from './dto/product-list.response';
import { ProductsService } from './products.service';

@ApiTags('products')
@ApiBearerAuth()
@Controller({ path: 'products', version: '1' })
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @ApiOkResponse({ type: ProductListResponseDto })
  @ApiProblemResponse(HttpStatus.BAD_REQUEST, 'Parámetros de consulta inválidos.')
  @ApiProblemResponse(HttpStatus.UNAUTHORIZED, 'Token de acceso ausente o inválido.')
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListProductsQuery,
  ): Promise<ProductListResponseDto> {
    // El tenant sale SIEMPRE del JWT (ADR-0002), nunca de la query ni del body.
    const page = await this.productsService.listProducts(user.tenantId, query);

    // El costo (y con él la ganancia) solo se muestra al owner.
    // `=== 'owner'` y no `!== 'seller'`: se permite por lista blanca. Si mañana
    // se agrega un rol (p. ej. 'cashier'), con `!== 'seller'` vería costos sin
    // que nadie lo decidiera; con `=== 'owner'`, un rol nuevo no ve nada
    // hasta que alguien lo agregue aquí a propósito. Falla cerrado.
    const includeCost = user.role === 'owner';

    return {
      ...page,
      // Lista explícita de campos (allow-list): una columna nueva en la consulta
      // no aparece en la API hasta que alguien la agregue aquí a propósito.
      // Fuera quedan imageKey y version.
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
          // Para quien no es owner la llave no existe en el JSON: ni siquiera
          // aparece como null, que revelaría que el campo está ahí y se oculta.
          ...(includeCost ? { cost: p.cost } : {}),
          isActive: p.isActive,
          stock: p.stock,
        }),
      ),
    };
  }
}
