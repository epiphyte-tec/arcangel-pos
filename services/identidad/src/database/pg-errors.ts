/** SQLSTATE de Postgres para una violación de UNIQUE (o de PRIMARY KEY). */
const UNIQUE_VIOLATION = '23505';

/**
 * ¿El error es una violación de UNIQUE? Si viene de node-postgres, trae
 * `constraint` con el nombre de la restricción, para saber qué campo chocó.
 *
 * Por qué se inserta y se atrapa el error, en vez de buscar antes si el valor
 * existe:
 * - Entre la búsqueda y el INSERT, otra petición podría insertar el mismo
 *   valor y ganar. La restricción UNIQUE es la única garantía atómica.
 * - RLS oculta las filas de otras tiendas: buscar un correo que ya usa otra
 *   tienda diría "disponible", y el INSERT chocaría de todos modos con la
 *   restricción, que es global.
 */
export function isUniqueViolation(
  error: unknown,
): error is { code: string; constraint?: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}
