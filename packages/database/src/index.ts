// API pública de @arcangel/database. Lo que no se exporta aquí es interno.
export { DATABASE, DatabaseModule } from './database.module';
export type { DatabaseModuleOptions } from './database.options';
export { withTenant } from './with-tenant';
export { isUniqueViolation } from './pg-errors';
export { OutboxModule } from './outbox/outbox.module';
export { OutboxRepository } from './outbox/outbox.repository';
export type { InsertOutboxEventData, JsonObject } from './outbox/outbox.repository';
