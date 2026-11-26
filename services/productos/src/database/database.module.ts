import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { DB } from './db.types';

/** Token de inyección: @Inject(DATABASE) private readonly db: Database */
export const DATABASE = Symbol('DATABASE');

/** Instancia de Kysely tipada con las tablas de la base de Productos. */
export type Database = Kysely<DB>;

function createDatabase(): Database {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL no está definida. Configúrala en el .env del servicio (ver .env.example).',
    );
  }

  return new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString, max: 10 }),
    }),
  });
}

@Global()
@Module({
  providers: [{ provide: DATABASE, useFactory: createDatabase }],
  exports: [DATABASE],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async onApplicationShutdown(): Promise<void> {
    // Cierra el pool: espera a que terminen las consultas en curso y libera las conexiones.
    await this.db.destroy();
  }
}
