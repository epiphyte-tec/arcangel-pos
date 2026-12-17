import { applyDecorators } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { ProblemDetailsDto } from './problem-details.dto';

/**
 * Documenta una respuesta de error en Swagger con
 * Content-Type: application/problem+json y el esquema ProblemDetailsDto.
 *
 * Por qué no basta `@ApiResponse({ status, type: ProblemDetailsDto })`:
 * con `type`, Swagger usa el Content-Type de la operación (application/json).
 * Con `content` explícito, cada respuesta de error declara el suyo sin cambiar
 * el de las respuestas exitosas.
 *
 * Uso: @ApiProblemResponse(401, 'Token ausente o inválido.')
 */
export function ApiProblemResponse(
  status: number,
  description: string,
): MethodDecorator & ClassDecorator {
  return applyDecorators(
    // Registra el esquema en components/schemas para que el $ref resuelva.
    ApiExtraModels(ProblemDetailsDto),
    ApiResponse({
      status,
      description,
      content: {
        'application/problem+json': {
          schema: { $ref: getSchemaPath(ProblemDetailsDto) },
        },
      },
    }),
  );
}
