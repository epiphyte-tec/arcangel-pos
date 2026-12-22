import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { TEST_DATABASE_URL } from './test-database-url';

/**
 * globalSetup de Jest: corre UNA vez antes de todas las suites de
 * integración. Aplica las migraciones a la base de prueba, para que el
 * esquema sea exactamente el de db/migrations (la fuente de verdad, ADR-0001).
 *
 * - execFileSync y no execSync: los argumentos van como arreglo, sin pasar
 *   por un shell (la URL lleva la contraseña y caracteres como ? y &).
 * - --wait: espera a que Postgres acepte conexiones (en CI, el contenedor
 *   puede seguir arrancando).
 * - --no-dump-schema: no reescribe db/schema.sql del repo desde la base de
 *   prueba.
 * - stdio 'inherit': la salida de dbmate se ve en la consola de Jest.
 * - cwd en la raíz del servicio: db/migrations se resuelve igual sin
 *   importar desde dónde se invoque Jest.
 */
export default function globalSetup(): void {
  execFileSync(
    'dbmate',
    [
      '--url',
      TEST_DATABASE_URL,
      '--migrations-dir',
      'db/migrations',
      '--no-dump-schema',
      '--wait',
      'up',
    ],
    { stdio: 'inherit', cwd: resolve(__dirname, '../../..') },
  );
}
