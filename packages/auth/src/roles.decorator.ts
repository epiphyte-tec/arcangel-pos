import { SetMetadata } from '@nestjs/common';
import type { Role } from './role';

export const ROLES_KEY = 'roles';

/**
 * Limita un endpoint (o un controller completo) a los roles indicados.
 * El del método reemplaza al de la clase; no se suman.
 * El tipo exige al menos un rol: `@Roles()` vacío no compila.
 */
export const Roles = (...roles: [Role, ...Role[]]) =>
  SetMetadata(ROLES_KEY, roles);
