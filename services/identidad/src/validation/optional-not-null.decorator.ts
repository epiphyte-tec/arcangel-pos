import { ValidateIf } from 'class-validator';

/**
 * Campo opcional de un PATCH: puede faltar, pero no ser null.
 *
 * @IsOptional() omite TODAS las validaciones con undefined y también con null:
 * `{ "name": null }` llegaría a una columna NOT NULL y saldría como 500.
 */
export const OptionalNotNull = (): PropertyDecorator =>
  ValidateIf((_dto, value) => value !== undefined);
