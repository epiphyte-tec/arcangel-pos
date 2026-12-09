import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { AuthenticatedUser } from './authenticated-user';
import { InvalidAccessTokenError } from './errors';
import { MODULE_OPTIONS_TOKEN } from './jwt-auth.module-definition';
import type { JwtAuthModuleOptions } from './jwt-auth.options';
import { ROLES, type Role } from './role';

/**
 * Verifica los access tokens que emite Identidad (JWT RS256).
 *
 * Elige la llave por `kid` dentro de un conjunto (JWKS), que entrega
 * `options.getKeySet()`: local en Identidad (createLocalJWKSet) y remoto en
 * los demás servicios (createRemoteJWKSet sobre /.well-known/jwks.json). Es
 * el mismo camino en todos, así que una rotación de llaves (varias en el
 * JWKS) funciona igual en cualquier servicio.
 */
@Injectable()
export class AccessTokenVerifier {
  private keySet?: JWTVerifyGetKey;

  constructor(
    @Inject(MODULE_OPTIONS_TOKEN)
    private readonly options: JwtAuthModuleOptions,
  ) {}

  async verify(token: string): Promise<AuthenticatedUser> {
    let payload: Awaited<ReturnType<typeof jwtVerify>>['payload'];

    try {
      ({ payload } = await jwtVerify(token, this.getKeySet(), {
        // Obligatorio: sin esta lista, el `alg` lo elige quien ARMA el token.
        // Es el ataque de confusión de algoritmos:
        // - `alg: none`: un token sin firma que una librería permisiva acepta;
        // - `alg: HS256` usando la llave PÚBLICA (que es pública) como secreto
        //   HMAC: si el verificador la usa como secreto, cualquiera puede
        //   firmar tokens válidos.
        // Fijando RS256, solo se acepta una firma RSA de nuestra llave privada.
        algorithms: ['RS256'],
        issuer: this.options.issuer,
        audience: this.options.audience,
        requiredClaims: ['sub', 'exp', 'tenant_id', 'role', 'sid'],
      }));
    } catch {
      // Sin `cause` ni el mensaje de jose: nunca se expone el token ni el
      // detalle de por qué falló (firma, vencido, emisor…).
      throw new InvalidAccessTokenError();
    }

    const { sub, tenant_id, role, sid } = payload;

    // requiredClaims solo exige que existan; aquí se valida su forma. La firma
    // prueba quién emitió el token, no que su contenido sea lo que esta
    // versión del código espera (p. ej. un rol desconocido).
    if (
      typeof sub !== 'string' ||
      typeof tenant_id !== 'string' ||
      typeof sid !== 'string' ||
      !ROLES.includes(role as Role)
    ) {
      throw new InvalidAccessTokenError();
    }

    return {
      userId: sub,
      tenantId: tenant_id,
      role: role as Role,
      sessionId: sid,
    };
  }

  /**
   * Se pide en el primer uso y se guarda: ver por qué `getKeySet` es una
   * función en JwtAuthModuleOptions.
   */
  private getKeySet(): JWTVerifyGetKey {
    this.keySet ??= this.options.getKeySet();
    return this.keySet;
  }
}
