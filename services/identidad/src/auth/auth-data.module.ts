import { Module } from '@nestjs/common';
import { AuthRepository } from './auth.repository';

/**
 * Solo el acceso a datos de credenciales y sesiones. Existe aparte de
 * AuthModule para que el CLI lo use sin arrastrar KeysModule, que exige la
 * llave privada JWT.
 */
@Module({
  providers: [AuthRepository],
  exports: [AuthRepository],
})
export class AuthDataModule {}
