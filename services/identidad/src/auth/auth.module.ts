import { Module } from '@nestjs/common';
import { KeysModule } from '../keys/keys.module';
import { AuthRepository } from './auth.repository';
import { TokenService } from './token.service';
import { PasswordModule } from './password.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionsService } from './sessions.service';
import { APP_GUARD } from '@nestjs/core';
import { AccessTokenVerifier } from './access-token.verifier';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PasswordChangeService } from './password-change.service';

@Module({
  imports: [KeysModule, PasswordModule],
  controllers: [AuthController],
  providers: [AuthService, TokenService, AuthRepository, SessionsService, 
    AccessTokenVerifier, { provide: APP_GUARD, useClass: JwtAuthGuard },
    PasswordChangeService,
  ],
  exports: [AccessTokenVerifier, PasswordChangeService],
})
export class AuthModule {}
