/**
 * @arcangel/testing: herramientas para las pruebas de integración contra
 * Postgres real (*.int-spec.ts) de los servicios.
 *
 * Es SOLO para pruebas: va siempre en devDependencies, nunca en
 * dependencies. Por eso la imagen de producción no lo instala ni lo copia, y
 * nada en src/ de un servicio debe importarlo.
 */
export { createTestDatabase } from './create-test-database';
export { createGate, type Gate } from './gate';
export { migrateTestDatabase } from './migrate-test-database';
export { waitForBlockedQuery } from './wait-for-blocked-query';
