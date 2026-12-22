import { ApiProperty } from '@nestjs/swagger';

/**
 * Respuesta de GET y PATCH /v1/tenant. Clase solo para documentar en Swagger;
 * el controller arma el objeto con allow-list explícita.
 *
 * Sin `status`: si la tienda está suspendida, el cliente se entera porque la
 * API lo rechaza, no por leer un campo. Exponerlo invitaría a que el front
 * decida reglas que le tocan al servidor.
 */
export class TenantResponseDto {
  @ApiProperty({ format: 'uuid', example: '0193a1b2-0000-7000-8000-0000000000aa' })
  id: string;

  @ApiProperty({ example: 'Tienda de ejemplo' })
  name: string;

  @ApiProperty({ description: 'Identificador legible para URLs.', example: 'tienda-ejemplo' })
  slug: string;

  @ApiProperty({ description: 'Zona horaria IANA.', example: 'America/Mexico_City' })
  timezone: string;

  @ApiProperty({ description: 'Código ISO 4217.', example: 'MXN' })
  currency: string;
}
