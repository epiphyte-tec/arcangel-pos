/** Access token ausente, malformado, con firma inválida, vencido o con claims incorrectos. */
export class InvalidAccessTokenError extends Error {
  constructor() {
    super('Token de acceso inválido.');
    this.name = 'InvalidAccessTokenError';
  }
}
