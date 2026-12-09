import { ConfigurableModuleBuilder } from '@nestjs/common';
import type { JwtAuthModuleOptions } from './jwt-auth.options';

/**
 * Genera la clase base de JwtAuthModule con forRoot(options) y
 * forRootAsync({ useFactory, inject, imports }), y el token con el que se
 * inyectan las opciones ya resueltas.
 */
export const { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN } =
  new ConfigurableModuleBuilder<JwtAuthModuleOptions>()
    .setClassMethodName('forRoot')
    .build();
