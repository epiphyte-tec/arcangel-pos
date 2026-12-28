import { resolve } from 'node:path';
import { migrateTestDatabase } from '@arcangel/testing';
import { TEST_DATABASE_URL } from './test-database-url';

/**
 * globalSetup de Jest: corre UNA vez antes de todas las suites de
 * integración y aplica las migraciones de Identidad a la base de prueba
 * (los detalles de cómo se llama a dbmate están en @arcangel/testing).
 *
 * La raíz del servicio se calcula desde este archivo (test/integration/
 * support → tres niveles arriba), no desde process.cwd(): así db/migrations
 * se resuelve igual sin importar desde dónde se invoque Jest.
 */
export default function globalSetup(): void {
  migrateTestDatabase(TEST_DATABASE_URL, resolve(__dirname, '../../..'));
}
