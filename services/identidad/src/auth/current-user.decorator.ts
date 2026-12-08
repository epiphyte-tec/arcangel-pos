import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from './access-token.verifier';

export type AuthenticatedRequest = Request & { user?: AuthenticatedUser };

/** Usuario autenticado que dejó el JwtAuthGuard en la petición. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const user = ctx.switchToHttp().getRequest<AuthenticatedRequest>().user;
    // Solo pasa si se usó @CurrentUser() en un endpoint @Public(): error de programación.
    if (!user) throw new Error('@CurrentUser() usado sin un usuario autenticado.');
    return user;
  },
);
