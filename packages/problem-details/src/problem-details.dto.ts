import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ProblemDetails } from './problem-details';

/**
 * Esquema de ProblemDetails para Swagger/OpenAPI. Solo documenta: la
 * respuesta real la arma ProblemDetailsFilter. Se usa a través de
 * @ApiProblemResponse, que además fija el Content-Type correcto.
 */
export class ProblemDetailsDto implements ProblemDetails {
  [extension: string]: unknown;

  @ApiProperty({
    description: "URI del tipo de problema; 'about:blank' si no hay semántica extra.",
    example: 'about:blank',
  })
  type: string;

  @ApiProperty({
    description: 'Resumen corto del tipo de problema.',
    example: 'Unauthorized',
  })
  title: string;

  @ApiProperty({ description: 'Código HTTP.', example: 401 })
  status: number;

  @ApiPropertyOptional({
    description: 'Explicación de esta ocurrencia.',
    example: 'Correo o contraseña incorrectos.',
  })
  detail?: string;

  @ApiPropertyOptional({ description: 'URI de esta ocurrencia.' })
  instance?: string;

  @ApiProperty({
    description: 'Identificador de la petición; el mismo que el encabezado X-Request-Id.',
    example: '7f1c2a9e-3b4d-4c5e-8f6a-1b2c3d4e5f60',
  })
  requestId: string;
}
