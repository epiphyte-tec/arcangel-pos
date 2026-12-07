import { Module } from '@nestjs/common';
import { KeysModule } from '../keys/keys.module';
import { AuthRepository } from './auth.repository';
import { TokenService } from './token.service';
import { PasswordModule } from './password.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionsService } from './sessions.service';

@Module({
  imports: [KeysModule, PasswordModule],
  controllers: [AuthController],
  providers: [AuthService, TokenService, AuthRepository, SessionsService],
})
export class AuthModule {}
