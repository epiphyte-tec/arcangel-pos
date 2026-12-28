import { Module } from '@nestjs/common';
import { OutboxModule } from '@arcangel/database';
import { TenantController } from './tenant.controller';
import { TenantRepository } from './tenant.repository';
import { TenantService } from './tenant.service';

@Module({
  imports: [OutboxModule],
  controllers: [TenantController],
  providers: [TenantService, TenantRepository],
})
export class TenantModule {}
