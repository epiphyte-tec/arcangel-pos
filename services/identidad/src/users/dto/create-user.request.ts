import { ROLES, type Role } from '@arcangel/auth';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';

/**
 * Cuerpo de POST /v1/users.
 *
 * Sin `password` ni `tenantId`, a propósito:
 * - La contraseña la genera el sistema (temporal, 144 bits) y se muestra una
 *   sola vez en la respuesta; el dueño no elige contraseñas por otros.
 * - La tienda sale SIEMPRE del token (ADR-0002), nunca del body.
 * Con forbidNonWhitelisted (configure-app.ts), enviarlos responde 400 en
 * lugar de ignorarse en silencio.
 */
export class CreateUserRequestDto {
  @ApiProperty({ example: 'vendedora@tienda-ejemplo.mx', maxLength: 254 })
  // Igual que en el login: normaliza antes de validar, porque la base exige
  // correos en minúsculas. Si no es string, se deja igual para que @IsEmail
  // responda 400 en lugar de que .trim() reviente con un 500.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254) // longitud máxima práctica de un correo (RFC 5321)
  email: string;

  @ApiProperty({ example: 'Vendedora de ejemplo', maxLength: 150 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150) // igual que varchar(150) en la migración de users
  displayName: string;

  @ApiProperty({ enum: ROLES, example: 'seller' })
  // Lista blanca con los roles del paquete: un rol nuevo se agrega en un
  // solo lugar (@arcangel/auth), y cualquier otro texto responde 400.
  @IsIn(ROLES)
  role: Role;
}
