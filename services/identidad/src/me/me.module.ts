import { Module } from '@nestjs/common';
import { MeController } from './me.controller';
import { MeRepository } from './me.repository';
import { MeService } from './me.service';
import { AuthModule } from '../auth/auth.module';

/**
 * Importa AuthModule por PasswordChangeService (lo exporta auth).
 * El JwtAuthGuard es global (APP_GUARD) y DATABASE viene del DatabaseModule global.
 */
@Module({
  imports: [AuthModule],
  controllers: [MeController],
  providers: [MeService, MeRepository],
})
export class MeModule {}
