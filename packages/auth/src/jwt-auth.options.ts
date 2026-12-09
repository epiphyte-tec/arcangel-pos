import type { JWTVerifyGetKey } from 'jose';

export interface JwtAuthModuleOptions {
  /** `iss` esperado, p. ej. 'arcangel-identidad'. */
  issuer: string;
  /** `aud` esperado, p. ej. 'arcangel-api'. */
  audience: string;
  /**
   * Regresa el conjunto de llaves públicas. Es una función, no el conjunto ya
   * armado, para que se evalúe de forma perezosa, en la primera verificación:
   * - En Identidad, el JWKS lo carga SigningKeysService en su onModuleInit,
   *   que corre DESPUÉS de construir los providers (y de resolver estas
   *   opciones). Un valor calculado al registrar el módulo sería undefined.
   * - En los demás servicios, `() => createRemoteJWKSet(url)` no hace ninguna
   *   petición HTTP al arrancar: el servicio levanta aunque Identidad todavía
   *   no responda, y las llaves se descargan cuando llega el primer token.
   */
  getKeySet: () => JWTVerifyGetKey;
}
