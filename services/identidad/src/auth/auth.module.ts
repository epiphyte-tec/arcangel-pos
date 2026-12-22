import { Module } from '@nestjs/common';
import { KeysModule } from '../keys/keys.module';
import { AuthDataModule } from './auth-data.module';
import { TokenService } from './token.service';
import { PasswordModule } from './password.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionsService } from './sessions.service';
import { PasswordChangeService } from './password-change.service';

@Module({
  imports: [KeysModule, PasswordModule, AuthDataModule],
  controllers: [AuthController],
  // El verificador de access tokens y el guard global los registra
  // JwtAuthModule (@arcangel/auth), importado en AppModule.
  providers: [
    AuthService,
    TokenService,
    SessionsService,
    PasswordChangeService,
  ],
  // AuthDataModule se reexporta: quien importa AuthModule (users/) recibe
  // AuthRepository para la bitácora (auth_events) y para revocar sesiones,
  // sin registrar un segundo AuthRepository. El provider vive solo en
  // AuthDataModule, que el CLI importa sin arrastrar KeysModule.
  exports: [PasswordChangeService, AuthDataModule],
})
export class AuthModule {}
