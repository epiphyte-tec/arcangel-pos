export interface ProblemDetailsModuleOptions {
  /**
   * Base que se antepone, tal cual, al `type` de cada ProblemException.
   * Debe incluir el separador final:
   *   'https://ejemplo.dev/problems/' + 'account-locked'  (una URL por tipo)
   *   'https://.../errores.md#'       + 'account-locked'  (un ancla por tipo)
   * Idealmente apunta a documentación del problema; el RFC no exige que la
   * URL resuelva.
   */
  typeBaseUrl: string;
}
