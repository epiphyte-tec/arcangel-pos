import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** Cuerpo de POST /v1/auth/login. */
export class LoginRequestDto {
  @ApiProperty({ example: 'dueno@tienda-ejemplo.mx', maxLength: 254 })
  // Normaliza antes de validar: la base exige correos en minúsculas.
  // Si no es string (p. ej. un número), se deja igual para que @IsEmail lo rechace
  // con un 400, en lugar de que .trim() reviente con un 500.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254) // longitud máxima práctica de un correo (RFC 5321)
  email: string;

  @ApiProperty({ example: 'contraseña-de-ejemplo', maxLength: 200 })
  @IsString()
  @IsNotEmpty()
  // Tope para que nadie mande megabytes a Argon2 y consuma CPU a propósito.
  @MaxLength(200)
  password: string;

  @ApiPropertyOptional({ example: 'Caja tianguis', maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  deviceName?: string;
}
