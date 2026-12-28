import { Body, Controller, Get, Ip, Patch } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import request from 'supertest';
import type { App } from 'supertest/types';
import { configureApp } from './configure-app';
import { OptionalNotNull } from './optional-not-null.decorator';

/**
 * Prueba HTTP de configureApp con una app mínima: un controller de prueba
 * versionado y un DTO con un campo opcional. No depende de ningún servicio:
 * comprueba lo que el paquete promete a todos (validación, versionado y
 * trust proxy), para que un cambio en configureApp no se descubra hasta las
 * pruebas de Identidad o, peor, en producción.
 */
class UpdateThingDto {
  @OptionalNotNull()
  @IsString()
  name?: string;
}

@Controller({ path: 'things', version: '1' })
class ThingsController {
  @Patch()
  update(@Body() dto: UpdateThingDto) {
    return { name: dto.name ?? null };
  }

  @Get('ip')
  ip(@Ip() ip: string) {
    return { ip };
  }
}

describe('configureApp', () => {
  let app: NestExpressApplication;
  let server: App;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ThingsController],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    server = app.getHttpServer() as App;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('validación', () => {
    it('caso 1: un campo válido responde 200', async () => {
      const res = await request(server).patch('/v1/things').send({ name: 'x' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ name: 'x' });
    });

    it('caso 2: el campo puede faltar (200)', async () => {
      const res = await request(server).patch('/v1/things').send({});

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ name: null });
    });

    it('caso 3: null no cuenta como "no vino" (400)', async () => {
      // Con @IsOptional() esto pasaría: ignora null igual que undefined.
      const res = await request(server).patch('/v1/things').send({ name: null });

      expect(res.status).toBe(400);
    });

    it('caso 4: un campo desconocido responde 400 (forbidNonWhitelisted)', async () => {
      // `name` es válido a propósito: el 400 solo puede venir de `otro`.
      // Sin forbidNonWhitelisted, whitelist lo quitaría en silencio y
      // respondería 200.
      const res = await request(server)
        .patch('/v1/things')
        .send({ name: 'x', otro: 1 });

      expect(res.status).toBe(400);
    });
  });

  describe('versionado', () => {
    it('caso 5: sin el prefijo de versión, la ruta no existe (404)', async () => {
      const res = await request(server).patch('/things').send({ name: 'x' });

      expect(res.status).toBe(404);
    });
  });

  describe('trust proxy', () => {
    it('caso 6: desde loopback, @Ip() toma la IP de X-Forwarded-For', async () => {
      // supertest conecta desde 127.0.0.1 (o ::1), que está en la lista de
      // proxies de confianza, igual que el gateway en la red de Docker.
      // 203.0.113.0/24 es un rango reservado para documentación (RFC 5737).
      const res = await request(server)
        .get('/v1/things/ip')
        .set('X-Forwarded-For', '203.0.113.7');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ip: '203.0.113.7' });
    });
  });
});
