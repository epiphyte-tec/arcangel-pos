import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

/** Cuerpo de POST /v1/auth/refresh y POST /v1/auth/logout. */
export class RefreshTokenRequestDto {
  @ApiProperty({
    description: 'Refresh token opaco recibido en el login o en el último refresh.',
    example: 'q3J0ZW1wbG8tZGUtcmVmcmVzaC10b2tlbi1maWN0aWNpbw',
    maxLength: 128,
    pattern: '^[A-Za-z0-9_-]+$',
  })
  @IsString()
  @IsNotEmpty()
  // Hoy el token mide 43 caracteres (32 bytes en base64url, sin relleno).
  // 128 deja margen si un día crece, y evita hashear cuerpos enormes.
  @MaxLength(128)
  // Alfabeto base64url: rechaza con 400 cualquier cosa que no pudo emitir
  // TokenService, antes de calcular el hash o tocar la base.
  @Matches(/^[A-Za-z0-9_-]+$/, {
    message: 'refreshToken debe ser base64url.',
  })
  refreshToken: string;
}
