import {
  type ArgumentsHost,
  BadRequestException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { ProblemDetailsFilter } from './problem-details.filter';
import { ProblemException } from './problem.exception';

const TYPE_BASE_URL = 'https://arcangel.test/problems/';
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Dobles de prueba: un ArgumentsHost que entrega una petición con los
 * encabezados dados, y un adaptador HTTP que anota lo que el filtro responde
 * en lugar de escribir en un socket.
 */
function setup(headers: Record<string, string> = {}) {
  const sent = {
    headers: {} as Record<string, string>,
    status: undefined as number | undefined,
    body: undefined as Record<string, unknown> | undefined,
  };
  const response = {};

  const httpAdapter = {
    setHeader: jest.fn((res: unknown, name: string, value: string) => {
      expect(res).toBe(response);
      sent.headers[name.toLowerCase()] = value;
    }),
    reply: jest.fn((res: unknown, body: Record<string, unknown>, status: number) => {
      expect(res).toBe(response);
      sent.body = body;
      sent.status = status;
    }),
  };

  const host = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({ headers }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;

  const filter = new ProblemDetailsFilter(
    { typeBaseUrl: TYPE_BASE_URL },
    { httpAdapter } as unknown as HttpAdapterHost,
  );

  return { filter, host, sent };
}

describe('ProblemDetailsFilter', () => {
  let loggerError: jest.SpyInstance;

  beforeEach(() => {
    // Silencia el log de los 500 y permite revisar qué se registró.
    loggerError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('ProblemException: type con la URL completa, y las extensiones en el cuerpo', () => {
    const { filter, host, sent } = setup({ 'x-request-id': 'req-1' });

    filter.catch(
      new ProblemException({
        status: 423,
        type: 'account-locked',
        title: 'Cuenta bloqueada',
        detail: 'Demasiados intentos fallidos.',
        // `status` en una extensión no debe pisar el miembro estándar.
        extensions: { lockedUntil: '2026-12-17T20:00:00.000Z', status: 999 },
      }),
      host,
    );

    expect(sent.status).toBe(423);
    expect(sent.body).toEqual({
      type: 'https://arcangel.test/problems/account-locked',
      title: 'Cuenta bloqueada',
      status: 423,
      detail: 'Demasiados intentos fallidos.',
      lockedUntil: '2026-12-17T20:00:00.000Z',
      requestId: 'req-1',
    });
  });

  it("UnauthorizedException('x'): about:blank, title Unauthorized, detail 'x'", () => {
    const { filter, host, sent } = setup({ 'x-request-id': 'req-2' });

    filter.catch(new UnauthorizedException('x'), host);

    expect(sent.status).toBe(401);
    expect(sent.body).toEqual({
      type: 'about:blank',
      title: 'Unauthorized',
      status: 401,
      detail: 'x',
      requestId: 'req-2',
    });
  });

  it('BadRequestException con un arreglo de mensajes (ValidationPipe): extensión errors', () => {
    const { filter, host, sent } = setup({ 'x-request-id': 'req-3' });
    const messages = ['email must be an email', 'password should not be empty'];

    filter.catch(new BadRequestException(messages), host);

    expect(sent.status).toBe(400);
    expect(sent.body).toEqual({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      detail: 'La petición tiene campos inválidos.',
      errors: messages,
      requestId: 'req-3',
    });
  });

  it('Error cualquiera: 500 sin el mensaje original en ninguna parte del cuerpo', () => {
    const { filter, host, sent } = setup({ 'x-request-id': 'req-4' });

    filter.catch(new Error('secreto de la base'), host);

    expect(sent.status).toBe(500);
    expect(sent.body).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      requestId: 'req-4',
    });
    expect(JSON.stringify(sent.body)).not.toContain('secreto');

    // El error completo sí queda en el log, con el requestId para encontrarlo.
    expect(loggerError).toHaveBeenCalledTimes(1);
    const [message, stack] = loggerError.mock.calls[0] as [string, string];
    expect(message).toContain('req-4');
    expect(stack).toContain('secreto de la base');
  });

  it('toma el requestId del encabezado x-request-id', () => {
    const { filter, host, sent } = setup({ 'x-request-id': 'abc123' });

    filter.catch(new UnauthorizedException(), host);

    expect(sent.body?.requestId).toBe('abc123');
    expect(sent.headers['x-request-id']).toBe('abc123');
  });

  it('genera un requestId si el encabezado no viene', () => {
    const { filter, host, sent } = setup();

    filter.catch(new UnauthorizedException(), host);

    expect(sent.body?.requestId).toMatch(UUID_REGEX);
    expect(sent.headers['x-request-id']).toBe(sent.body?.requestId);
  });

  it('genera un requestId si el encabezado no tiene forma de identificador', () => {
    const { filter, host, sent } = setup({ 'x-request-id': 'a b<script>' });

    filter.catch(new UnauthorizedException(), host);

    expect(sent.body?.requestId).toMatch(UUID_REGEX);
  });

  it('responde con Content-Type application/problem+json y el encabezado X-Request-Id', () => {
    const { filter, host, sent } = setup({ 'x-request-id': 'req-5' });

    filter.catch(new Error('cualquiera'), host);

    expect(sent.headers['content-type']).toBe('application/problem+json');
    expect(sent.headers['x-request-id']).toBe('req-5');
  });
});
