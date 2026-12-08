import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createLocalJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { UserRole } from '../database/db.types';
import { SigningKeysService } from '../keys/signing-keys.service';
import { InvalidAccessTokenError } from './auth.errors';

const ROLES: readonly UserRole[] = ['owner', 'seller'];

/** Quién hace la petición, según un access token ya verificado. */
export interface AuthenticatedUser {
  userId: string;
  tenantId: string;
  role: UserRole;
  sessionId: string;
}

/**
 * Verifica los access tokens que emite TokenService.
 *
 * Usa un JWKS local, armado con el mismo JWKS público que se publica en
 * /.well-known/jwks.json. Es el mismo camino que seguirá Productos con
 * createRemoteJWKSet(url): elegir la llave por `kid` dentro de un conjunto.
 * Así, la verificación de Identidad no es un caso especial con la llave
 * privada a la mano, y una rotación de llaves (varias en el JWKS) funcionará
 * igual aquí que en los demás servicios.
 */
@Injectable()
export class AccessTokenVerifier {
  private readonly issuer: string;
  private readonly audience: string;
  private keySet?: JWTVerifyGetKey;

  constructor(
    private readonly signingKeys: SigningKeysService,
    config: ConfigService,
  ) {
    this.issuer = config.get<string>('JWT_ISSUER', 'arcangel-identidad');
    this.audience = config.get<string>('JWT_AUDIENCE', 'arcangel-api');
  }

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
        issuer: this.issuer,
        audience: this.audience,
        requiredClaims: ['sub', 'exp', 'tenant_id', 'role', 'sid'],
      }));
    } catch {
      // Sin `cause` ni el mensaje de jose: nunca se expone el token ni el
      // detalle de por qué falló (firma, vencido, emisor…).
      throw new InvalidAccessTokenError();
    }

    const { sub, tenant_id, role, sid } = payload;

    // requiredClaims solo exige que existan; aquí se valida su forma.
    if (
      typeof sub !== 'string' ||
      typeof tenant_id !== 'string' ||
      typeof sid !== 'string' ||
      !ROLES.includes(role as UserRole)
    ) {
      throw new InvalidAccessTokenError();
    }

    return {
      userId: sub,
      tenantId: tenant_id,
      role: role as UserRole,
      sessionId: sid,
    };
  }

  /**
   * Se arma en el primer uso, no en el constructor: SigningKeysService carga
   * la llave y el JWKS en su onModuleInit, que Nest ejecuta después de
   * construir todos los providers. En el constructor, getJwks() todavía
   * regresaría undefined.
   */
  private getKeySet(): JWTVerifyGetKey {
    this.keySet ??= createLocalJWKSet(this.signingKeys.getJwks());
    return this.keySet;
  }
}
