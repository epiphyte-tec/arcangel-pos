/**
 * Cuerpo de error en formato Problem Details (RFC 9457, que reemplaza al
 * RFC 7807). Se envía con Content-Type: application/problem+json.
 *
 * Miembros estándar (RFC 9457, sección 3.1):
 * - type: URI que identifica el TIPO de problema. 'about:blank' significa
 *   "sin semántica extra más allá del código HTTP".
 * - title: resumen corto del tipo; no cambia de una ocurrencia a otra.
 * - status: el código HTTP (repetido en el cuerpo por comodidad del cliente).
 * - detail: explicación de ESTA ocurrencia, para personas.
 * - instance: URI de esta ocurrencia concreta.
 *
 * requestId es una extensión propia (la sección 3.2 permite miembros
 * adicionales): el mismo valor que el encabezado X-Request-Id, para
 * encontrar la petición en los logs.
 */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  requestId: string;
  [extension: string]: unknown;
}
