import { ConfigurableModuleBuilder } from '@nestjs/common';
import type { ProblemDetailsModuleOptions } from './problem-details.options';

/**
 * Genera la clase base de ProblemDetailsModule con forRoot(options) y
 * forRootAsync({ useFactory, inject, imports }), y el token con el que el
 * filtro recibe las opciones ya resueltas.
 */
export const { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN } =
  new ConfigurableModuleBuilder<ProblemDetailsModuleOptions>()
    .setClassMethodName('forRoot')
    .build();
