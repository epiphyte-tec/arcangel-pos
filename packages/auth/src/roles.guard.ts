import {
  ForbiddenException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from './current-user.decorator';
import type { Role } from './role';
import { ROLES_KEY } from './roles.decorator';

// No dice qué rol hacía falta: esa información le sirve a quien explora la
// API para saber qué cuenta comprometer, y al usuario legítimo no le cambia nada.
const FORBIDDEN_MESSAGE = 'No tienes permiso para realizar esta acción.';

/**
 * Autorización por rol: deja pasar solo a los roles listados en @Roles().
 *
 * Corre DESPUÉS de JwtAuthGuard. Autenticar (¿quién eres?, 401) y autorizar
 * (¿puedes hacer esto?, 403) son preguntas distintas: este guard no valida
 * tokens, solo lee el usuario que JwtAuthGuard dejó en `request.user`.
 *
 * Síncrono: solo compara metadatos con un dato que ya está en memoria.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // El método primero: su @Roles() reemplaza al de la clase (no se suman).
    // Así un controller "solo owner" puede abrir un endpoint concreto a más
    // roles, o cerrarlo más, de forma explícita y visible en ese método.
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // Sin @Roles(): basta con estar autenticado (eso ya lo decidió JwtAuthGuard).
    // Solo `undefined` cuenta como "sin restricción": un arreglo vacío puesto
    // con SetMetadata a mano no entra aquí, y más abajo no deja pasar a nadie.
    if (roles === undefined) {
      return true;
    }

    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();

    // Hay @Roles() pero no hay usuario: el endpoint también tiene @Public()
    // (JwtAuthGuard no corrió la verificación), o los guards están en el orden
    // equivocado. Es un error de configuración, no del cliente: Error y no
    // HttpException, para que salga como 500 y se registre en los logs.
    // Falla cerrado: ante la duda, no se deja pasar.
    if (!user) {
      throw new Error(
        'RolesGuard: el endpoint exige roles pero no hay usuario autenticado. ' +
          '¿Tiene @Roles() junto con @Public(), o RolesGuard corre antes que JwtAuthGuard?',
      );
    }

    // Lista blanca: pasa solo si su rol está listado. Nunca "pasa si no es X":
    // un rol nuevo (p. ej. 'manager') quedaría con acceso por omisión.
    if (!roles.includes(user.role)) {
      throw new ForbiddenException(FORBIDDEN_MESSAGE);
    }
    return true;
  }
}
