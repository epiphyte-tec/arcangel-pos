import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AccessTokenVerifier } from './access-token.verifier';
import type { AuthenticatedUser } from './authenticated-user';
import type { AuthenticatedRequest } from './current-user.decorator';
import { InvalidAccessTokenError } from './errors';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Public } from './public.decorator';

const MESSAGE = 'Token de acceso inválido o ausente.';

const user: AuthenticatedUser = {
  userId: '0193a1b2-0000-7000-8000-000000000001',
  tenantId: '0193a1b2-0000-7000-8000-0000000000aa',
  role: 'seller',
  sessionId: '0193a1b2-0000-7000-8000-0000000000f0',
};

// Controller de prueba: el Reflector real lee los metadatos que dejan los
// decoradores, así que se prueba @Public() de verdad, no un mock.
class TestController {
  @Public()
  open(this: void) {}

  closed(this: void) {}
}

/** ExecutionContext mínimo: lo que el guard usa y nada más. */
function buildContext(
  handler: () => void,
  headers: Record<string, string> = {},
): { context: ExecutionContext; request: AuthenticatedRequest } {
  const request = { headers } as AuthenticatedRequest;
  const context = {
    getHandler: () => handler,
    getClass: () => TestController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { context, request };
}

describe('JwtAuthGuard', () => {
  let verify: jest.Mock<Promise<AuthenticatedUser>, [string]>;
  let guard: JwtAuthGuard;

  beforeEach(() => {
    verify = jest.fn().mockResolvedValue(user);
    guard = new JwtAuthGuard(new Reflector(), {
      verify,
    } as unknown as AccessTokenVerifier);
  });

  /** Ejecuta el guard y regresa el error que lanzó. */
  async function rejection(context: ExecutionContext): Promise<unknown> {
    return guard.canActivate(context).then(
      () => {
        throw new Error('El guard dejó pasar la petición.');
      },
      (error: unknown) => error,
    );
  }

  it('endpoint @Public(): pasa sin verificar ni leer el encabezado', async () => {
    const { context } = buildContext(TestController.prototype.open);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verify).not.toHaveBeenCalled();
  });

  it('sin encabezado Authorization: UnauthorizedException', async () => {
    const { context } = buildContext(TestController.prototype.closed);

    const error = await rejection(context);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as UnauthorizedException).message).toBe(MESSAGE);
    expect(verify).not.toHaveBeenCalled();
  });

  it('esquema Basic: UnauthorizedException', async () => {
    const { context } = buildContext(TestController.prototype.closed, {
      authorization: 'Basic dXN1YXJpbzpjb250cmFzZcOxYQ==',
    });

    const error = await rejection(context);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as UnauthorizedException).message).toBe(MESSAGE);
    expect(verify).not.toHaveBeenCalled();
  });

  it('"bearer" en minúsculas: pasa y deja el usuario en request.user', async () => {
    const { context, request } = buildContext(TestController.prototype.closed, {
      authorization: 'bearer token.de.prueba',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verify).toHaveBeenCalledWith('token.de.prueba');
    expect(request.user).toEqual(user);
  });

  it('el verificador lanza: UnauthorizedException con el mismo mensaje', async () => {
    verify.mockRejectedValue(new InvalidAccessTokenError());
    const { context, request } = buildContext(TestController.prototype.closed, {
      authorization: 'Bearer token.de.prueba',
    });

    const error = await rejection(context);

    expect(error).toBeInstanceOf(UnauthorizedException);
    // Mismo mensaje que "sin encabezado": el cliente no distingue el motivo.
    expect((error as UnauthorizedException).message).toBe(MESSAGE);
    expect(request.user).toBeUndefined();
  });
});
