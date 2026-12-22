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

/** El PATCH no trae ningún campo: no hay nada que modificar. */
export class EmptyUserUpdateError extends Error {
  constructor() {
    super('Envía al menos un campo para modificar.');
    this.name = 'EmptyUserUpdateError';
  }
}

/**
 * El dueño intenta hacerse a sí mismo una operación que no se permite por
 * esta vía (p. ej. darse de baja o restablecer su propia contraseña, que va
 * por /me/password). Recibe el mensaje porque cada operación explica su caso.
 */
export class CannotModifySelfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CannotModifySelfError';
  }
}
