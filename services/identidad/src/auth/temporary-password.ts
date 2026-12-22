import { randomBytes } from 'node:crypto';

/**
 * Contraseña temporal para un alta (dueño desde el CLI, vendedor desde la
 * administración).
 *
 * 18 bytes aleatorios = 144 bits de entropía = 24 caracteres base64url.
 *
 * El valor nunca se registra en logs ni en eventos: solo se muestra una vez a
 * quien hace el alta. En la base queda únicamente su hash.
 */
export function generateTemporaryPassword(): string {
  return randomBytes(18).toString('base64url');
}
