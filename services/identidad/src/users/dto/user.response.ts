import { ROLES, type Role } from '@arcangel/auth';
import { ApiProperty } from '@nestjs/swagger';
import type { UserStatus } from '../../database/db.types';

// Clases solo para documentar en Swagger; el controller arma los objetos con
// allow-list explícita (sin password_hash ni contadores de intentos).

export class UserResponseDto {
  @ApiProperty({ format: 'uuid', example: '0193a1b2-0000-7000-8000-000000000002' })
  id: string;

  @ApiProperty({ example: 'vendedora@tienda-ejemplo.mx' })
  email: string;

  @ApiProperty({ example: 'Vendedora de ejemplo' })
  displayName: string;

  @ApiProperty({ enum: ROLES, example: 'seller' })
  role: Role;

  @ApiProperty({ enum: ['active', 'disabled'], example: 'active' })
  status: UserStatus;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'ISO 8601; null si nunca ha iniciado sesión.',
    example: '2026-12-22T18:00:00.000Z',
  })
  lastLoginAt: string | null;

  @ApiProperty({ format: 'date-time', example: '2026-12-22T17:30:00.000Z' })
  createdAt: string;
}

export class UserListResponseDto {
  @ApiProperty({ type: [UserResponseDto] })
  items: UserResponseDto[];

  @ApiProperty({ example: 3, description: 'Total con los mismos filtros, sin paginar.' })
  total: number;

  @ApiProperty({ example: 50 })
  limit: number;

  @ApiProperty({ example: 0 })
  offset: number;
}

export class CreateUserResponseDto {
  @ApiProperty({ type: UserResponseDto })
  user: UserResponseDto;

  @ApiProperty({
    description:
      'Contraseña temporal. Solo aparece en esta respuesta: no se guarda en claro ' +
      'ni se puede volver a consultar. Entrégala al usuario por un canal seguro.',
    example: 'q3Xr9TbN0kLmZ2vWc8YhP1sA',
  })
  temporaryPassword: string;
}

/** Respuesta de POST /v1/users/{id}/reset-password. */
export class ResetPasswordResponseDto {
  @ApiProperty({
    description:
      'Contraseña temporal. Solo aparece en esta respuesta: no se guarda en claro ' +
      'ni se puede volver a consultar. Entrégala al usuario por un canal seguro.',
    example: 'q3Xr9TbN0kLmZ2vWc8YhP1sA',
  })
  temporaryPassword: string;
}
