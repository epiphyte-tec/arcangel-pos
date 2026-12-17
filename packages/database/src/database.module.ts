import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import {
  ConfigurableModuleClass,
  MODULE_OPTIONS_TOKEN,
} from './database.module-definition';
import type { DatabaseModuleOptions } from './database.options';

/**
 * Token de inyección de la instancia de Kysely. En cada servicio:
 *   @Inject(DATABASE) private readonly db: Kysely<DB>
 * donde DB es el tipo generado con kysely-codegen para la base de ESE servicio.
 */
export const DATABASE = Symbol('DATABASE');

const DEFAULT_POOL_MAX = 10;

function createDatabase(options: DatabaseModuleOptions): Kysely<any> {
  // Sin URL, pg se conectaría a localhost con valores por defecto: mejor
  // fallar al arrancar con un mensaje claro.
  if (!options.connectionString) {
    throw new Error(
      'DatabaseModule: falta connectionString (¿DATABASE_URL en el .env del servicio?).',
    );
  }

  // `new Pool()` no abre conexiones: se conecta hasta la primera consulta.
  // Kysely<any> porque el paquete no conoce las tablas de ningún servicio;
  // cada servicio lo tipa con su propio DB al inyectarlo.
  return new Kysely<any>({
    dialect: new PostgresDialect({
      pool: new Pool({
        connectionString: options.connectionString,
        max: options.poolMax ?? DEFAULT_POOL_MAX,
      }),
    }),
  });
}

/**
 * Conexión a PostgreSQL con Kysely para un servicio.
 *
 * Uso:
 *   DatabaseModule.forRootAsync({
 *     inject: [ConfigService],
 *     useFactory: (config: ConfigService) => ({
 *       connectionString: config.getOrThrow('DATABASE_URL'),
 *     }),
 *   })
 */
@Module({
  providers: [
    {
      provide: DATABASE,
      inject: [MODULE_OPTIONS_TOKEN],
      useFactory: createDatabase,
    },
  ],
  exports: [DATABASE],
})
export class DatabaseModule
  extends ConfigurableModuleClass
  implements OnApplicationShutdown
{
  constructor(@Inject(DATABASE) private readonly db: Kysely<any>) {
    super();
  }

  async onApplicationShutdown(): Promise<void> {
    // Cierra el pool: espera a que terminen las consultas en curso y libera las conexiones.
    await this.db.destroy();
  }
}
