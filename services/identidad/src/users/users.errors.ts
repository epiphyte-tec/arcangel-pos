/** El usuario no existe o es de otra tienda: no se distingue (no se revela que existe). */
export class UserNotFoundError extends Error {
  constructor() {
    super('Usuario no encontrado.');
    this.name = 'UserNotFoundError';
  }
}

/**
 * El correo ya está registrado. El mensaje no dice en qué tienda: los correos
 * son únicos en todo el sistema, y decirlo revelaría datos de otra tienda.
 */
export class EmailUnavailableError extends Error {
  constructor() {
    super('Ese correo ya está registrado.');
    this.name = 'EmailUnavailableError';
  }
}

/**
 * Quien hace la petición ya no es un dueño activo (lo deshabilitaron o lo
 * degradaron a vendedor), aunque su access token siga vigente hasta 15 min.
 */
export class ActorNotActiveOwnerError extends Error {
  constructor() {
    super('Ya no tienes permiso para administrar usuarios.');
    this.name = 'ActorNotActiveOwnerError';
  }
}
