import { ApiProperty } from '@nestjs/swagger';
import type { UserRole } from '../../database/db.types';

// Clases solo para documentar la respuesta en Swagger.

export class MeUserDto {
  @ApiProperty({ format: 'uuid', example: '0193a1b2-0000-7000-8000-000000000001' })
  id: string;

  @ApiProperty({ example: 'dueno@tienda-ejemplo.mx' })
  email: string;

  @ApiProperty({ example: 'Dueño de ejemplo' })
  displayName: string;

  @ApiProperty({ enum: ['owner', 'seller'], example: 'owner' })
  role: UserRole;
}

export class MeTenantDto {
  @ApiProperty({ format: 'uuid', example: '0193a1b2-0000-7000-8000-0000000000aa' })
  id: string;

  @ApiProperty({ example: 'Tienda de ejemplo' })
  name: string;

  @ApiProperty({ description: 'Zona horaria IANA.', example: 'America/Mexico_City' })
  timezone: string;

  @ApiProperty({ description: 'Código ISO 4217.', example: 'MXN' })
  currency: string;
}

export class MeResponseDto {
  @ApiProperty({ type: MeUserDto })
  user: MeUserDto;

  @ApiProperty({ type: MeTenantDto })
  tenant: MeTenantDto;
}
