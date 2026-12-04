/** Correo inexistente, contraseña incorrecta, usuario o tienda inactivos: todos dan el mismo error. */
export class InvalidCredentialsError extends Error {
  constructor() {
    super('Credenciales inválidas.');
    this.name = 'InvalidCredentialsError';
  }
}

/** La cuenta está bloqueada por intentos fallidos hasta `lockedUntil`. */
export class AccountLockedError extends Error {
  constructor(readonly lockedUntil: Date) {
    super('Cuenta bloqueada temporalmente.');
    this.name = 'AccountLockedError';
  }
}
