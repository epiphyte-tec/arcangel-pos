import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { ProblemDetails } from './problem-details';
import { MODULE_OPTIONS_TOKEN } from './problem-details.module-definition';
import type { ProblemDetailsModuleOptions } from './problem-details.options';
import { ProblemException } from './problem.exception';

const REQUEST_ID_HEADER = 'x-request-id';
const PROBLEM_CONTENT_TYPE = 'application/problem+json';
const INVALID_FIELDS_DETAIL = 'La petición tiene campos inválidos.';

/**
 * Un requestId que llega de fuera se copia a un encabezado de respuesta y a
 * los logs: solo se acepta con forma de identificador (el gateway genera
 * hexadecimal o UUID). Cualquier otra cosa se reemplaza por uno nuevo.
 */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** Lo mínimo que el filtro lee de la petición (Express y Fastify lo tienen). */
interface RequestLike {
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Convierte TODO error que escape de un controller, guard, pipe, interceptor
 * o middleware en una respuesta RFC 9457 con requestId.
 *
 * @Catch() sin argumentos: también los errores que no son HttpException.
 * Así ningún error sale con el formato por defecto de Nest.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);
  private readonly typeBaseUrl: string;

  constructor(
    @Inject(MODULE_OPTIONS_TOKEN) options: ProblemDetailsModuleOptions,
    private readonly adapterHost: HttpAdapterHost,
  ) {
    // Concatenación simple, sin agregar separador: la base puede terminar en
    // '/' (una URL por tipo) o en '#' (un ancla por tipo en un solo documento).
    this.typeBaseUrl = options.typeBaseUrl;
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    // Este filtro solo sabe responder HTTP. En otro contexto (microservicios,
    // websockets) se relanza para que lo maneje el mecanismo de ese contexto.
    if (host.getType() !== 'http') {
      throw exception;
    }

    const ctx = host.switchToHttp();
    const request = ctx.getRequest<RequestLike>();
    const response = ctx.getResponse<unknown>();
    const requestId = this.resolveRequestId(request);

    const body = this.toProblem(exception, requestId);

    // A través del adaptador (y no de res.json de Express) el filtro no se
    // ata a una plataforma HTTP concreta.
    const { httpAdapter } = this.adapterHost;
    httpAdapter.setHeader(response, 'X-Request-Id', requestId);
    httpAdapter.setHeader(response, 'Content-Type', PROBLEM_CONTENT_TYPE);
    httpAdapter.reply(response, body, body.status);
  }

  private resolveRequestId(request: RequestLike): string {
    const header = request.headers[REQUEST_ID_HEADER];
    if (typeof header === 'string' && SAFE_REQUEST_ID.test(header)) {
      return header;
    }
    return randomUUID();
  }

  private toProblem(exception: unknown, requestId: string): ProblemDetails {
    if (exception instanceof ProblemException) {
      const status = exception.getStatus();
      return {
        // Primero las extensiones: los miembros estándar van después y no se
        // pueden sobrescribir desde una extensión.
        ...exception.extensions,
        type: this.typeBaseUrl + exception.type,
        title: exception.title,
        status,
        ...(exception.detail !== undefined ? { detail: exception.detail } : {}),
        requestId,
      };
    }

    if (exception instanceof HttpException) {
      return this.fromHttpException(exception, requestId);
    }

    // Error inesperado: bug, base caída, librería que lanzó algo raro...
    //
    // Por qué un 500 nunca expone el mensaje original: ese mensaje lo escribió
    // quien programó (o la librería), no está pensado para el cliente. Puede
    // traer el SQL que falló, nombres de tablas o columnas, la cadena de
    // conexión, rutas del servidor o datos de otro tenant. Además le dice a un
    // atacante qué tecnología corre y cómo provocar fallas. El cliente recibe
    // solo el requestId; con él, el error completo se encuentra en los logs.
    this.logger.error(
      `Error no controlado (requestId=${requestId})`,
      exception instanceof Error ? exception.stack : String(exception),
    );
    return {
      type: 'about:blank',
      title: STATUS_CODES[HttpStatus.INTERNAL_SERVER_ERROR] ?? 'Internal Server Error',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      requestId,
    };
  }

  /**
   * Excepciones de Nest (UnauthorizedException, NotFoundException, la del
   * ValidationPipe...) o HttpException genéricas.
   */
  private fromHttpException(
    exception: HttpException,
    requestId: string,
  ): ProblemDetails {
    const status = exception.getStatus();
    // Con type 'about:blank', el RFC pide que title sea el nombre estándar
    // del código HTTP (sección 4.2.1).
    const problem: ProblemDetails = {
      type: 'about:blank',
      title: STATUS_CODES[status] ?? 'Error',
      status,
      requestId,
    };

    // getResponse() es lo que se pasó al constructor: un texto, o un objeto.
    // Las excepciones de Nest lo arman como { message, error, statusCode }.
    const response = exception.getResponse();
    const message =
      typeof response === 'string'
        ? response
        : (response as { message?: unknown }).message;

    if (Array.isArray(message)) {
      // El ValidationPipe regresa un mensaje por cada campo inválido.
      problem.detail = INVALID_FIELDS_DETAIL;
      problem.errors = message;
    } else if (typeof message === 'string') {
      problem.detail = message;
    }
    // Un objeto sin `message` (p. ej. { status: 'error', database: 'unreachable' })
    // queda sin detail: no hay un texto para personas que copiar.
    return problem;
  }
}
