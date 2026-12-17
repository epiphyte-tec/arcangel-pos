import { ProblemException } from '@arcangel/problem-details';
import { HttpStatus } from '@nestjs/common';
import type { AccountLockedError } from './auth.errors';

/**
 * Traduce AccountLockedError (error de dominio) a la respuesta HTTP 423.
 * La usan el login (AuthController) y el cambio de contraseña (MeController):
 * vive aquí para que el contrato del 423 esté definido en un solo lugar.
 */
export function accountLockedProblem(error: AccountLockedError): ProblemException {
  return new ProblemException({
    status: HttpStatus.LOCKED,
    type: 'account-locked',
    title: 'Cuenta bloqueada temporalmente',
    detail: 'Demasiados intentos fallidos. Intenta de nuevo después de lockedUntil.',
    extensions: { lockedUntil: error.lockedUntil.toISOString() },
  });
}
