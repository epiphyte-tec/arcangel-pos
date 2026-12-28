import { ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Configuración de la app que afecta cómo se atiende cada petición.
 *
 * Existe para que las pruebas HTTP (createNestApplication + supertest) usen
 * EXACTAMENTE la misma configuración que producción. Si una prueba arma su
 * propio ValidationPipe o se le olvida el versionado, puede pasar en verde
 * contra una app distinta de la que corre en Docker: por ejemplo, sin
 * forbidNonWhitelisted, un PATCH con `currency` respondería 200 en la prueba
 * y 400 en producción.
 *
 * Lo que solo tiene sentido en un proceso real (enableShutdownHooks, Swagger,
 * listen) se queda en main.ts.
 */
export function configureApp(app: NestExpressApplication): void {
  // Detrás del gateway (Nginx), la conexión llega desde el proxy, no desde el
  // cliente. Con trust proxy, Express toma la IP real de X-Forwarded-For (y
  // @Ip() la usa en auth_events), pero solo si quien la manda es un proxy de
  // confianza: loopback o una red privada (la red interna de Docker). Desde
  // cualquier otra dirección, el encabezado se ignora y no se puede falsificar.
  app.set('trust proxy', 'loopback, uniquelocal');

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  // Rutas versionadas: @Controller({ version: '1' }) → /v1/...
  app.enableVersioning({ type: VersioningType.URI });
}
