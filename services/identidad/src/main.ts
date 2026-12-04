import { ValidationPipe, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { NestExpressApplication } from '@nestjs/platform-express';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set('trust proxy', 'loopback, uniquelocal');
  app.enableShutdownHooks();

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  // Rutas versionadas: @Controller({ version: '1' }) → /v1/...
  app.enableVersioning({ type: VersioningType.URI });

  // Swagger en /docs
  const config = new DocumentBuilder()
    .setTitle('Arcángel POS · Identidad')
    .setDescription(
      'Autenticación, usuarios y tiendas. Contrato: docs/api/01-identidad.md',
    )
    .setVersion('0.1.0')
    .addBearerAuth()
    .addServer('/api/identidad', 'Vía gateway')
    .addServer('/', 'Directo al servicio (desarrollo)')
    .build();
  SwaggerModule.setup('docs', app, () =>
    SwaggerModule.createDocument(app, config),
  );

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
