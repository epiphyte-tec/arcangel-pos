import { Module } from '@nestjs/common';
import { AuthDataModule } from '../auth/auth-data.module';
import { PasswordModule } from '../auth/password.module';
import { RecoveryService } from './recovery.service';

/** Recuperación de acceso desde el servidor (CLI). No se importa en AppModule. */
@Module({
  imports: [AuthDataModule, PasswordModule],
  providers: [RecoveryService],
  exports: [RecoveryService],
})
export class RecoveryModule {}
