import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/** Query string de GET /v1/products. Paginación según docs/api/00-convenciones.md. */
export class ListProductsQuery {
  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 50 })
  @IsOptional()
  @Type(() => Number) // la query string siempre llega como texto: "50" → 50
  @IsInt()
  @Min(1)
  @Max(200)
  limit: number = 50;

  @ApiPropertyOptional({ minimum: 0, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset: number = 0;

  @ApiPropertyOptional({ maxLength: 100, description: 'Busca en SKU y nombre (sin distinguir mayúsculas)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
