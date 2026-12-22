/** PATCH /v1/tenant sin ningún campo editable: no hay nada que modificar. */
export class EmptyTenantUpdateError extends Error {
  constructor() {
    super('Envía al menos un campo para modificar.');
    this.name = 'EmptyTenantUpdateError';
  }
}
