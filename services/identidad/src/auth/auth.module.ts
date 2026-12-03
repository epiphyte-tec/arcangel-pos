import { Module } from '@nestjs/common';
import { KeysModule } from '../keys/keys.module';
import { AuthRepository } from './auth.repository';
import { PasswordHasher } from './password-hasher.service';
import { TokenService } from './token.service';

@Module({
  imports: [KeysModule],
  providers: [PasswordHasher, TokenService, AuthRepository],
  exports: [PasswordHasher],
})
export class AuthModule {}
