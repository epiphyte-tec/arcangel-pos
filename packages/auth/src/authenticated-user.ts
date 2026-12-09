import type { Role } from './role';

/** Quién hace la petición, según un access token ya verificado. */
export interface AuthenticatedUser {
  userId: string;
  tenantId: string;
  role: Role;
  /** `sid` del token: el family_id de la sesión en Identidad. */
  sessionId: string;
}
