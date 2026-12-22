import { JwtAuthModule } from '@arcangel/auth';
import { DatabaseModule } from '@arcangel/database';
import { HealthModule } from '@arcangel/health';
import { ProblemDetailsModule } from '@arcangel/problem-details';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { createLocalJWKSet } from 'jose';
import { KeysModule } from './keys/keys.module';
import { AuthModule } from './auth/auth.module';
import { MeModule } from './me/me.module';
import { SigningKeysService } from './keys/signing-keys.service';
import { TenantModule } from './tenant/tenant.module';
import { UsersModule } from './users/users.module';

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
    KeysModule,
    AuthModule,
    MeModule,
    TenantModule,
    UsersModule,
    // Protege TODOS los endpoints (guard global); los públicos usan @Public().
    // Identidad verifica con un JWKS local, armado con las mismas llaves que
    // publica en /.well-known/jwks.json; los demás servicios usarán
    // createRemoteJWKSet sobre esa URL.
    JwtAuthModule.forRootAsync({
      imports: [KeysModule],
      inject: [SigningKeysService, ConfigService],
      useFactory: (keys: SigningKeysService, config: ConfigService) => ({
        issuer: config.get<string>('JWT_ISSUER', 'arcangel-identidad'),
        audience: config.get<string>('JWT_AUDIENCE', 'arcangel-api'),
        // Perezoso: getJwks() regresa undefined hasta que SigningKeysService
        // ejecute su onModuleInit, que corre después de esta factory.
        getKeySet: () => createLocalJWKSet(keys.getJwks()),
      }),
    }),
  ],
})
export class AppModule {}
