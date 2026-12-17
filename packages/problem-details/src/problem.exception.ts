import { HttpException } from '@nestjs/common';

export interface ProblemExceptionParams {
  /** Código HTTP, p. ej. 423. */
  status: number;
  /**
   * Identificador corto y estable del tipo de problema, p. ej. 'account-locked'.
   * El filtro lo convierte en URL anteponiendo typeBaseUrl.
   */
  type: string;
  /** Resumen corto del tipo; el mismo para todas las ocurrencias. */
  title: string;
  /** Explicación de esta ocurrencia. */
  detail?: string;
  /**
   * Miembros adicionales del cuerpo (p. ej. { lockedUntil: '...' }).
   * No pueden reemplazar type, title, status, detail ni requestId.
   */
  extensions?: Record<string, unknown>;
}

/**
 * Error HTTP con un tipo de problema propio (RFC 9457). Para errores sin
 * semántica extra basta con las excepciones de Nest (NotFoundException...),
 * que el filtro convierte en type: 'about:blank'.
 */
export class ProblemException extends HttpException {
  readonly type: string;
  readonly title: string;
  readonly detail?: string;
  readonly extensions: Record<string, unknown>;

  constructor(params: ProblemExceptionParams) {
    // HttpException usa el primer argumento como `message`; así los logs y
    // las pruebas muestran algo legible.
    super(params.detail ?? params.title, params.status);
    this.type = params.type;
    this.title = params.title;
    this.detail = params.detail;
    this.extensions = params.extensions ?? {};
  }
}
