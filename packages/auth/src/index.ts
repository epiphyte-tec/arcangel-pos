// API pública de @arcangel/auth. Lo que no se exporta aquí es interno:
// se puede cambiar sin romper a los servicios que usan el paquete.
export { JwtAuthModule } from './jwt-auth.module';
export type { JwtAuthModuleOptions } from './jwt-auth.options';
export { AccessTokenVerifier } from './access-token.verifier';
export type { AuthenticatedUser } from './authenticated-user';
export { ROLES, type Role } from './role';
export { InvalidAccessTokenError } from './errors';
export { IS_PUBLIC_KEY, Public } from './public.decorator';
export {
  CurrentUser,
  type AuthenticatedRequest,
} from './current-user.decorator';
export { ROLES_KEY, Roles } from './roles.decorator';
