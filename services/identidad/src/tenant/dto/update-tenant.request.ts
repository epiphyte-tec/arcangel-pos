import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, IsTimeZone, Matches, MaxLength } from 'class-validator';
import { OptionalNotNull } from '../../validation/optional-not-null.decorator';

/**
 * Cuerpo de PATCH /v1/tenant. Todos los campos son opcionales, pero ninguno
 * acepta null, y al menos uno debe venir (lo valida TenantService).
 *
 * Sin `currency` a propósito: cambiarla no convierte los importes ya
 * guardados, así que "800.00" pasaría de pesos a dólares sin que nadie lo
 * note. Con forbidNonWhitelisted (main.ts), enviarla responde 400 en lugar de
 * ignorarse en silencio. Lo mismo aplica a slug y status.
 */
export class UpdateTenantRequestDto {
  @ApiPropertyOptional({ example: 'Tienda de ejemplo', maxLength: 150 })
  @OptionalNotNull()
  // Solo si es string: con otro tipo, @IsString responde un 400 claro en vez
  // de que .trim() truene y salga como 500.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  // Igual que varchar(150) en la migración de tenants.
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({
    description: 'Zona horaria IANA. Define el "día de negocio" de las ventas en Reportes.',
    example: 'America/Mexico_City',
  })
  @OptionalNotNull()
  @IsTimeZone()
  // @IsTimeZone usa Intl, que también acepta offsets como "+05:00" o "-06:00".
  // Postgres los interpreta con el signo invertido (convención POSIX: "-06:00"
  // es 6 h al ESTE de UTC). Una tienda en CDMX con "-06:00" vería sus ventas
  // de la tarde contadas en el día siguiente en Reportes. Exigir que empiece
  // con letra deja pasar solo nombres (America/Mexico_City, UTC, Etc/GMT+6),
  // que significan lo mismo en Node y en Postgres.
  @Matches(/^[A-Za-z]/, {
    message: 'timezone debe ser un nombre IANA, p. ej. America/Mexico_City.',
  })
  timezone?: string;
}
