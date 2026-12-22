import { Module } from '@nestjs/common';
import { OutboxRepository } from './outbox.repository';

/**
 * No es global: cada módulo que escribe eventos importa OutboxModule, y así
 * su lista de imports muestra que produce eventos.
 */
@Module({
  providers: [OutboxRepository],
  exports: [OutboxRepository],
})
export class OutboxModule {}
