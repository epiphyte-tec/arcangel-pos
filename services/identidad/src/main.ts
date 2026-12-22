import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);
  app.enableShutdownHooks();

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
