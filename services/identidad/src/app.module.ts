import { JwtAuthModule } from '@arcangel/auth';
import { DatabaseModule } from '@arcangel/database';
import { HealthModule } from '@arcangel/health';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { createLocalJWKSet } from 'jose';
import { KeysModule } from './keys/keys.module';
import { AuthModule } from './auth/auth.module';
import { MeModule } from './me/me.module';
import { SigningKeysService } from './keys/signing-keys.service';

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
    KeysModule,
    AuthModule,
    MeModule,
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
