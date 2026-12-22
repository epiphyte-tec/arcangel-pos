/**
 * Conexión de las pruebas de integración: una base de PRUEBA, desechable.
 *
 * No se usa DATABASE_URL a propósito: esa variable (y el .env del servicio)
 * apunta a la base de desarrollo. Si las pruebas la usaran, llenarían de
 * tiendas de prueba la base con la que trabajas, o algo peor.
 *
 * Se conecta como identidad_svc, el mismo rol que usa la aplicación, nunca
 * como postgres: hay que probar con el rol que de verdad corre en
 * producción. Un superusuario (o un rol con BYPASSRLS) se salta las
 * políticas de Row-Level Security, aunque la tabla tenga FORCE: vería las
 * filas de todas las tiendas, y las pruebas de aislamiento FALLARÍAN, con
 * mensajes que parecerían un error de RLS cuando el problema es el rol. El
 * caso 1 de rls.int-spec.ts lo detecta primero y dice la causa.
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgres://identidad_svc:test@localhost:5433/identidad?sslmode=disable';
