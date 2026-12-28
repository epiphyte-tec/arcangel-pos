import { execFileSync } from 'node:child_process';

/**
 * Aplica las migraciones a la base de prueba, para que el esquema sea
 * exactamente el de db/migrations (la fuente de verdad, ADR-0001). Pensada
 * para el globalSetup de Jest, que corre UNA vez antes de todas las suites
 * de integración.
 *
 * - execFileSync y no execSync: los argumentos van como arreglo, sin pasar
 *   por un shell (la URL lleva la contraseña y caracteres como ? y &).
 * - --wait: espera a que Postgres acepte conexiones (en CI, el contenedor
 *   puede seguir arrancando).
 * - --no-dump-schema: no reescribe db/schema.sql del repo desde la base de
 *   prueba.
 * - stdio 'inherit': la salida de dbmate se ve en la consola de Jest.
 * - cwd en `serviceRoot`, la raíz del servicio: db/migrations se resuelve
 *   igual sin importar desde dónde se invoque Jest.
 */
export function migrateTestDatabase(connectionString: string, serviceRoot: string): void {
  execFileSync(
    'dbmate',
    [
      '--url',
      connectionString,
      '--migrations-dir',
      'db/migrations',
      '--no-dump-schema',
      '--wait',
      'up',
    ],
    { stdio: 'inherit', cwd: serviceRoot },
  );
}
