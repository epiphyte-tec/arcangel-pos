import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

/**
 * No importa DatabaseModule: el token DATABASE llega porque ese módulo es
 * global (isGlobal: true por defecto en @arcangel/database). El servicio
 * debe importar DatabaseModule.forRoot/forRootAsync en su AppModule.
 */
@Module({
  controllers: [HealthController],
})
export class HealthModule {}
