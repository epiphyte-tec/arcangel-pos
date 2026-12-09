/** Roles de usuario. Deben coincidir con el enum user_role de Identidad. */
export type Role = 'owner' | 'seller';

/** Lista para validar en runtime (los tipos de TypeScript no existen ahí). */
export const ROLES: readonly Role[] = ['owner', 'seller'];
