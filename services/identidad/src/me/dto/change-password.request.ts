import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

/** Cuerpo de POST /v1/me/password. */
export class ChangePasswordRequestDto {
  @ApiProperty({ example: 'contraseña-actual-de-ejemplo', maxLength: 200 })
  @IsString()
  @IsNotEmpty()
  // Mismo tope que el login: evita mandar megabytes a Argon2.
  @MaxLength(200)
  currentPassword: string;

  @ApiProperty({
    example: 'una frase larga de ejemplo',
    minLength: 12,
    maxLength: 200,
  })
  @IsString()
  // NIST SP 800-63B: la longitud protege más que las reglas de composición
  // (mayúscula, número, símbolo), que solo empujan a patrones predecibles
  // como "Password1!". Por eso solo se exige un mínimo de longitud, se
  // aceptan espacios y cualquier carácter, y se permiten frases largas.
  @MinLength(12)
  @MaxLength(200)
  newPassword: string;
}
