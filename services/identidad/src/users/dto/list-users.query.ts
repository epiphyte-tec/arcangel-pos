import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import type { UserStatus } from '../../database/db.types';

export const USER_STATUSES: readonly UserStatus[] = ['active', 'disabled'];

/** Query string de GET /v1/users. Paginación según docs/api/00-convenciones.md. */
export class ListUsersQuery {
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

  @ApiPropertyOptional({ enum: USER_STATUSES, description: 'Sin este parámetro, lista todos' })
  // En una query string no existe null: el parámetro viene o no viene.
  @IsOptional()
  @IsIn(USER_STATUSES)
  status?: UserStatus;
}
