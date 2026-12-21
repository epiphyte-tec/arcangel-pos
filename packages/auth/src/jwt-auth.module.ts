import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessTokenVerifier } from './access-token.verifier';
import { JwtAuthGuard } from './jwt-auth.guard';
import { ConfigurableModuleClass } from './jwt-auth.module-definition';
import { RolesGuard } from './roles.guard';

/**
 * Autenticación con access tokens de Identidad.
 *
 * OJO: importar este módulo protege TODOS los endpoints de la aplicación,
 * no solo los del módulo que lo importa. APP_GUARD registra JwtAuthGuard como
 * guard global; lo que no exija token debe marcarse con @Public().
 * Impórtalo una sola vez, en el AppModule.
 *
 * Uso:
 *   JwtAuthModule.forRoot({ issuer, audience, getKeySet })
 *   JwtAuthModule.forRootAsync({ useFactory: (config: ConfigService) => ({…}), inject: [ConfigService] })
 */
@Module({
  providers: [
    AccessTokenVerifier,
    // El orden importa: los guards globales corren en el orden de registro.
    // JwtAuthGuard deja request.user (o 401); RolesGuard lo lee (o 403).
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [AccessTokenVerifier],
})
export class JwtAuthModule extends ConfigurableModuleClass {}
