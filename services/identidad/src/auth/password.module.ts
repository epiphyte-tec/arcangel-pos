import { Module } from '@nestjs/common';
import { PasswordHasher } from './password-hasher.service';

/**
 * Módulo mínimo con el hasher de contraseñas. Lo importa onboarding (y el CLI)
 * sin arrastrar KeysModule, que exige la llave privada JWT.
 */
@Module({
  providers: [PasswordHasher],
  exports: [PasswordHasher],
})
export class PasswordModule {}
