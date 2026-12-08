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

/** Refresh token inexistente, vencido, revocado o reusado: todos dan el mismo error. */
export class InvalidRefreshTokenError extends Error {
  constructor() {
    super('Sesión inválida o expirada.');
    this.name = 'InvalidRefreshTokenError';
  }
}

/** Access token ausente, malformado, con firma inválida, vencido o con claims incorrectos. */
export class InvalidAccessTokenError extends Error {
  constructor() {
    super('Token de acceso inválido.');
    this.name = 'InvalidAccessTokenError';
  }
}

/** La contraseña actual no coincide (cambio de contraseña). */
export class InvalidCurrentPasswordError extends Error {
  constructor() {
    super('La contraseña actual es incorrecta.');
    this.name = 'InvalidCurrentPasswordError';
  }
}

/** La contraseña nueva es igual a la actual. */
export class SamePasswordError extends Error {
  constructor() {
    super('La contraseña nueva debe ser distinta de la actual.');
    this.name = 'SamePasswordError';
  }
}
