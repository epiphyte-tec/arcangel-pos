import {
  ForbiddenException,
  HttpException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedUser } from './authenticated-user';
import type { AuthenticatedRequest } from './current-user.decorator';
import type { Role } from './role';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

const MESSAGE = 'No tienes permiso para realizar esta acción.';

function userWithRole(role: Role): AuthenticatedUser {
  return {
    userId: '0193a1b2-0000-7000-8000-000000000001',
    tenantId: '0193a1b2-0000-7000-8000-0000000000aa',
    role,
    sessionId: '0193a1b2-0000-7000-8000-0000000000f0',
  };
}

// Controllers de prueba: el Reflector real lee los metadatos que dejan los
// decoradores reales. Hay uno sin @Roles() de clase y otro con
// @Roles('owner') de clase, porque el guard consulta las dos fuentes.

class OpenController {
  noRoles(this: void) {}

  @Roles('owner')
  ownerOnly(this: void) {}

  @Roles('seller')
  sellerOnly(this: void) {}
}

@Roles('owner')
class OwnerController {
  // Sin decorador: hereda la restricción de la clase.
  inherited(this: void) {}

  // El del método reemplaza al de la clase: lo abre también a seller.
  @Roles('owner', 'seller')
  widened(this: void) {}
}

/**
 * ExecutionContext mínimo: lo que el guard usa y nada más. `controller` es
 * la clase dueña del handler, como haría Nest.
 */
function buildContext(
  controller: abstract new () => unknown,
  handler: () => void,
  user?: AuthenticatedUser,
): ExecutionContext {
  const request = { headers: {}, user } as AuthenticatedRequest;
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  let guard: RolesGuard;

  beforeEach(() => {
    guard = new RolesGuard(new Reflector());
  });

  /** Ejecuta el guard (síncrono) y regresa el error que lanzó. */
  function thrownBy(context: ExecutionContext): unknown {
    try {
      guard.canActivate(context);
    } catch (error) {
      return error;
    }
    throw new Error('El guard dejó pasar la petición.');
  }

  it('1. sin @Roles(): pasa un seller (basta con estar autenticado)', () => {
    const context = buildContext(
      OpenController,
      OpenController.prototype.noRoles,
      userWithRole('seller'),
    );

    expect(guard.canActivate(context)).toBe(true);
  });

  it("2. @Roles('owner') en el método: pasa un owner", () => {
    const context = buildContext(
      OpenController,
      OpenController.prototype.ownerOnly,
      userWithRole('owner'),
    );

    expect(guard.canActivate(context)).toBe(true);
  });

  it("3. @Roles('owner') en el método, con un seller: ForbiddenException con el mensaje exacto", () => {
    const context = buildContext(
      OpenController,
      OpenController.prototype.ownerOnly,
      userWithRole('seller'),
    );

    const error = thrownBy(context);

    expect(error).toBeInstanceOf(ForbiddenException);
    // El mensaje no menciona qué rol hacía falta.
    expect((error as ForbiddenException).message).toBe(MESSAGE);
  });

  it("4. @Roles('owner') en la clase y método sin decorador: rechaza a un seller", () => {
    const context = buildContext(
      OwnerController,
      OwnerController.prototype.inherited,
      userWithRole('seller'),
    );

    const error = thrownBy(context);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).message).toBe(MESSAGE);
  });

  it("5. @Roles('owner') en la clase y @Roles('owner', 'seller') en el método: pasa un seller", () => {
    const context = buildContext(
      OwnerController,
      OwnerController.prototype.widened,
      userWithRole('seller'),
    );

    // El método reemplaza a la clase: si se aplicara la de la clase
    // (o se buscara en el orden equivocado), el seller sería rechazado.
    expect(guard.canActivate(context)).toBe(true);
  });

  it("6. @Roles('seller') con un owner: ForbiddenException (no hay jerarquía de roles)", () => {
    const context = buildContext(
      OpenController,
      OpenController.prototype.sellerOnly,
      userWithRole('owner'),
    );

    const error = thrownBy(context);

    // owner no es "más que" seller: solo pasan los roles listados.
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).message).toBe(MESSAGE);
  });

  it("7. @Roles('owner') sin request.user: lanza un Error que NO es HttpException", () => {
    const context = buildContext(
      OpenController,
      OpenController.prototype.ownerOnly,
    );

    const error = thrownBy(context);

    // Error de configuración (@Roles() con @Public(), o guards en otro orden):
    // debe salir como 500 y quedar en los logs, no como un 401/403 que
    // parezca culpa del cliente.
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(HttpException);
  });
});
