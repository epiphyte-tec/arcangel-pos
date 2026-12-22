import { Module } from '@nestjs/common';
import { KeysModule } from '../keys/keys.module';
import { AuthRepository } from './auth.repository';
import { TokenService } from './token.service';
import { PasswordModule } from './password.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionsService } from './sessions.service';
import { PasswordChangeService } from './password-change.service';

@Module({
  imports: [KeysModule, PasswordModule],
  controllers: [AuthController],
  // El verificador de access tokens y el guard global los registra
  // JwtAuthModule (@arcangel/auth), importado en AppModule.
  providers: [
    AuthService,
    TokenService,
    AuthRepository,
    SessionsService,
    PasswordChangeService,
  ],
  // AuthRepository: users/ lo usa para la bitácora (auth_events) y, en el
  // PR C, para revocar las sesiones de un usuario.
  exports: [PasswordChangeService, AuthRepository],
})
export class AuthModule {}
