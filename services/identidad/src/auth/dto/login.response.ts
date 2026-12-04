import { ApiProperty } from '@nestjs/swagger';
import type { UserRole } from '../../database/db.types';

// Clases solo para documentar la respuesta en Swagger.

export class LoginUserDto {
  @ApiProperty({ format: 'uuid', example: '0193a1b2-0000-7000-8000-000000000001' })
  id: string;

  @ApiProperty({ example: 'Dueño de ejemplo' })
  displayName: string;

  @ApiProperty({ enum: ['owner', 'seller'], example: 'owner' })
  role: UserRole;

  @ApiProperty({ format: 'uuid', example: '0193a1b2-0000-7000-8000-0000000000aa' })
  tenantId: string;
}

export class LoginResponseDto {
  @ApiProperty({
    description: 'JWT RS256 de vida corta. Se envía como `Authorization: Bearer`.',
    example: 'eyJhbGciOiJSUzI1NiIsImtpZCI6ImVqZW1wbG8iLCJ0eXAiOiJKV1QifQ.e30.firma',
  })
  accessToken: string;

  @ApiProperty({ description: 'Segundos de vida del access token.', example: 900 })
  expiresIn: number;

  @ApiProperty({
    description: 'Token opaco para renovar la sesión. Guárdalo de forma segura.',
    example: 'q3J0ZW1wbG8tZGUtcmVmcmVzaC10b2tlbi1maWN0aWNpbw',
  })
  refreshToken: string;

  @ApiProperty({ type: LoginUserDto })
  user: LoginUserDto;
}
