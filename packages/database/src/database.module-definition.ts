import { ConfigurableModuleBuilder } from '@nestjs/common';
import type { DatabaseModuleOptions } from './database.options';

/**
 * Genera la clase base de DatabaseModule con forRoot(options) y
 * forRootAsync({ useFactory, inject, imports }).
 *
 * `isGlobal` es un "extra": modifica la definición del módulo (global: true),
 * pero no llega al objeto de opciones que se inyecta. Por defecto es true:
 * el servicio importa DatabaseModule una vez, en AppModule, y cualquier
 * módulo puede inyectar DATABASE sin volver a importarlo.
 */
export const { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN } =
  new ConfigurableModuleBuilder<DatabaseModuleOptions>()
    .setClassMethodName('forRoot')
    .setExtras({ isGlobal: true }, (definition, extras) => ({
      ...definition,
      global: extras.isGlobal,
    }))
    .build();
