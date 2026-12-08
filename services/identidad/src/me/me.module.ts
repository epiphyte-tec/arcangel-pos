import { Module } from '@nestjs/common';
import { MeController } from './me.controller';
import { MeRepository } from './me.repository';
import { MeService } from './me.service';

/**
 * No importa AuthModule: de auth solo usa tipos, errores y decoradores
 * (imports de TypeScript, no providers). El JwtAuthGuard es global (APP_GUARD)
 * y DATABASE viene del DatabaseModule global.
 */
@Module({
  controllers: [MeController],
  providers: [MeService, MeRepository],
})
export class MeModule {}
