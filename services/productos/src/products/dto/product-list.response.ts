import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

// Clases solo para documentar la respuesta en Swagger.
// `cost` es opcional: solo se incluye para el rol owner.

export class ProductStockDto {
  @ApiProperty({ format: 'uuid' })
  locationId: string;

  @ApiProperty({ example: 'Bodega' })
  locationName: string;

  @ApiProperty({ example: 3 })
  quantity: number;
}

export class ProductListItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'HAS-ML-001' })
  sku: string;

  @ApiProperty({ example: 'Spider-Man' })
  name: string;

  @ApiProperty({ format: 'uuid' })
  brandId: string;

  @ApiProperty({ example: 'Hasbro' })
  brandName: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  productLineId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Marvel Legends' })
  productLineName: string | null;

  // Dinero como texto decimal, nunca number (ADR-0004).
  @ApiProperty({ type: String, example: '800.00' })
  listPrice: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '520.00',
    description:
      'Costo unitario como texto decimal ("800.00"), o null si el producto no tiene ' +
      'costo registrado. Solo se incluye para el rol owner; para los demás roles ' +
      'la propiedad no aparece.',
  })
  cost?: string | null;

  @ApiProperty()
  isActive: boolean;

  @ApiProperty({ type: [ProductStockDto] })
  stock: ProductStockDto[];
}

export class ProductListResponseDto {
  @ApiProperty({ type: [ProductListItemDto] })
  items: ProductListItemDto[];

  @ApiProperty({ example: 948 })
  total: number;

  @ApiProperty({ example: 50 })
  limit: number;

  @ApiProperty({ example: 0 })
  offset: number;
}
