/**
 * Política de bloqueo por intentos fallidos. La comparten el login y el cambio
 * de contraseña: los dos suman al mismo contador (users.failed_login_count).
 */
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

/** Longitud máxima del User-Agent que se guarda en auth_events. */
export const USER_AGENT_MAX_LENGTH = 300;
