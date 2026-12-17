import type { Kysely } from 'kysely';
import type { DB } from './db.types';

/**
 * Kysely tipado con las tablas de la base de ESTE servicio. El token DATABASE
 * y la conexión vienen de @arcangel/database; el tipo, de aquí:
 *   @Inject(DATABASE) private readonly db: Database
 */
export type Database = Kysely<DB>;
