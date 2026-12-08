import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessTokenVerifier } from './access-token.verifier';
import type { AuthenticatedRequest } from './current-user.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';

// "Bearer <token>". El esquema no distingue mayúsculas (RFC 9110 §11.1);
// el token no lleva espacios (un JWT son tres partes base64url unidas por puntos).
const BEARER_REGEX = /^Bearer +(\S+)$/i;

const UNAUTHORIZED_MESSAGE = 'Token de acceso inválido o ausente.';

/**
 * Exige un access token válido, salvo en los endpoints marcados con @Public().
 * Si pasa, deja el usuario en `request.user` para @CurrentUser().
 *
 * Siempre el mismo mensaje: el cliente no necesita saber si faltó el
 * encabezado, si el formato estaba mal o si el token venció; a quien prueba
 * tokens falsificados, esa diferencia sí le serviría.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: AccessTokenVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // El método primero: un @Public() en el handler basta aunque la clase no lo tenga.
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const match = BEARER_REGEX.exec(request.headers.authorization ?? '');
    if (!match) {
      throw new UnauthorizedException(UNAUTHORIZED_MESSAGE);
    }

    try {
      request.user = await this.verifier.verify(match[1]);
    } catch {
      throw new UnauthorizedException(UNAUTHORIZED_MESSAGE);
    }
    return true;
  }
}
