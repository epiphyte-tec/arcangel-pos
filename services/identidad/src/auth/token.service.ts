import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SignJWT } from 'jose';
import { SigningKeysService } from '../keys/signing-keys.service';
import { UserRole } from '../database/db.types';

const ACCESS_TOKEN_TTL_SECONDS = 900; // 15 minutos
const REFRESH_TOKEN_TTL_SECONDS = 14 * 24 * 60 * 60; // 14 días
const REFRESH_TOKEN_BYTES = 32; // 256 bits de entropía

export interface AccessTokenClaims {
  userId: string;
  tenantId: string;
  role: UserRole;
  /**
   * Va en el JWT como `sid`: el family_id de la sesión (todos los refresh
   * tokens de una misma sesión comparten family_id). `sid` es un claim
   * estándar de OpenID Connect para identificar la sesión.
   * Lo usaremos al cambiar la contraseña: con el `sid` del access token
   * sabemos cuál es la sesión actual, para revocar todas las demás familias
   * del usuario y conservar solo esta.
   */
  sessionId: string;
}

export interface IssuedAccessToken {
  token: string;
  expiresIn: number;
}

export interface IssuedRefreshToken {
  token: string;
  tokenHash: string;
  expiresAt: Date;
}

/**
 * Emite los tokens de sesión:
 * - access token: JWT RS256 de vida corta, verificable por cualquier servicio
 *   con el JWKS público, sin consultar a Identidad;
 * - refresh token: valor opaco y aleatorio. Al cliente se le entrega el valor;
 *   en la base solo se guarda su hash.
 */
@Injectable()
export class TokenService {
  private readonly issuer: string;
  private readonly audience: string;

  constructor(
    private readonly signingKeys: SigningKeysService,
    config: ConfigService,
  ) {
    this.issuer = config.get<string>('JWT_ISSUER', 'arcangel-identidad');
    this.audience = config.get<string>('JWT_AUDIENCE', 'arcangel-api');
  }

  async issueAccessToken({
    userId,
    tenantId,
    role,
    sessionId,
  }: AccessTokenClaims): Promise<IssuedAccessToken> {
    const { key, kid } = this.signingKeys.getSigningKey();

    const token = await new SignJWT({ tenant_id: tenantId, role, sid: sessionId })
      .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
      .setJti(randomUUID())
      .sign(key);

    return { token, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
  }

  createRefreshToken(): IssuedRefreshToken {
    const token = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');

    return {
      token,
      tokenHash: this.hashRefreshToken(token),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
    };
  }

  /**
   * ¿Por qué SHA-256 y no Argon2 (como las contraseñas)?
   *
   * Argon2 es lento a propósito para que adivinar contraseñas humanas, de poca
   * entropía, sea caro. Un refresh token son 32 bytes aleatorios (256 bits):
   * no hay diccionario ni fuerza bruta posible, así que la lentitud no aporta
   * seguridad y solo cuesta CPU en cada refresh.
   *
   * Además, SHA-256 es determinista (sin salt): el mismo token siempre da el
   * mismo hash, lo que permite buscarlo directamente con
   * `WHERE token_hash = $1` sobre un índice. Con Argon2 (salt aleatorio)
   * habría que saber de antemano qué fila comparar.
   *
   * Guardar el hash, y no el token, protege si la base se filtra: quien la lea
   * no puede usar los hashes para renovar sesiones.
   */
  hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
