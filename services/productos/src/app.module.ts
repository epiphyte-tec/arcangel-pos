import { JwtAuthModule } from '@arcangel/auth';
import { DatabaseModule } from '@arcangel/database';
import { HealthModule } from '@arcangel/health';
import { ProblemDetailsModule } from '@arcangel/problem-details';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { createRemoteJWKSet } from 'jose';
import { ProductsModule } from './products/products.module';

const DEFAULT_PROBLEM_TYPE_BASE_URL =
  'https://github.com/epiphyte-tec/arcangel-pos/blob/main/docs/api/errores.md#';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connectionString: config.getOrThrow<string>('DATABASE_URL'),
        poolMax: 10,
      }),
    }),
    HealthModule,
    // Filtro global: toda respuesta de error sale en formato RFC 9457.
    ProblemDetailsModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        // Base de los `type` de ProblemException: '<base>account-locked'.
        // Por defecto apunta al catálogo de errores del repositorio; el `#`
        // final convierte cada type en un ancla de ese documento.
        typeBaseUrl: config.get<string>(
          'PROBLEM_TYPE_BASE_URL',
          DEFAULT_PROBLEM_TYPE_BASE_URL,
        ),
      }),
    }),
    ProductsModule,
    // Protege TODOS los endpoints (guard global); los públicos usan @Public().
    // Productos no tiene llaves propias: descarga las públicas de Identidad.
    JwtAuthModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        // Se lee aquí, al arrancar, y no dentro de getKeySet: si falta
        // JWKS_URL, el servicio no levanta (fail fast) en lugar de fallar
        // hasta la primera petición con token.
        const jwksUrl = new URL(config.getOrThrow<string>('JWKS_URL'));

        return {
          issuer: config.get<string>('JWT_ISSUER', 'arcangel-identidad'),
          audience: config.get<string>('JWT_AUDIENCE', 'arcangel-api'),
          // createRemoteJWKSet no hace ninguna petición al crearse: descarga
          // el JWKS en la primera verificación. Productos arranca aunque
          // Identidad todavía no responda.
          getKeySet: () =>
            createRemoteJWKSet(jwksUrl, {
              // Cuánto tiempo se usan las llaves descargadas sin volver a
              // pedirlas: 5 min, igual que el `Cache-Control: max-age=300`
              // del JWKS de Identidad. jose no lee ese encabezado, así que se
              // replica a mano: Identidad promete que sus llaves se pueden
              // cachear 5 min, y así ambos lados usan la misma regla.
              cacheMaxAge: 5 * 60_000,
              // Si llega un token con un `kid` que no está en el caché, se
              // vuelve a descargar el JWKS (así se detecta una rotación de
              // llaves), pero como máximo una vez cada 30 s. Sin este límite,
              // tokens con `kid` inventados harían que cada petición
              // golpeara a Identidad.
              cooldownDuration: 30_000,
              // Tiempo máximo de espera por Identidad. Si no responde en 5 s,
              // se aborta la descarga y la verificación falla, en lugar de
              // dejar la petición colgada.
              timeoutDuration: 5_000,
            }),
        };
      },
    }),
  ],
})
export class AppModule {}
