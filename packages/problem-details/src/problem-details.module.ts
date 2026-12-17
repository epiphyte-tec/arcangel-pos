import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ProblemDetailsFilter } from './problem-details.filter';
import { ConfigurableModuleClass } from './problem-details.module-definition';

/**
 * Respuestas de error en formato RFC 9457 para TODA la aplicación.
 *
 * APP_FILTER registra ProblemDetailsFilter como filtro global (igual que
 * JwtAuthModule con APP_GUARD): aplica a todos los controllers, no solo a los
 * del módulo que lo importa. Impórtalo una sola vez, en el AppModule.
 *
 * Con APP_FILTER (y no app.useGlobalFilters en main.ts) el filtro se crea con
 * inyección de dependencias: recibe sus opciones y HttpAdapterHost, y también
 * aplica en las pruebas que compilan el AppModule.
 *
 * Uso:
 *   ProblemDetailsModule.forRoot({ typeBaseUrl: 'https://.../problems/' })
 */
@Module({
  providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
})
export class ProblemDetailsModule extends ConfigurableModuleClass {}
