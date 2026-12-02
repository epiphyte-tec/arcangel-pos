import { readFile } from 'node:fs/promises';
import { createPublicKey } from 'node:crypto';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { calculateJwkThumbprint, exportJWK, importPKCS8, type JWK } from 'jose';

const ALG = 'RS256';

export interface SigningKey {
  key: CryptoKey;
  kid: string;
}

export interface Jwks {
  keys: JWK[];
}

/**
 * Carga la llave privada RS256 al arrancar y expone:
 * - la llave privada + kid, para firmar access tokens;
 * - el JWKS público, para que los demás servicios verifiquen las firmas.
 *
 * Si la llave no se puede cargar, el servicio no arranca (fail fast).
 * Los mensajes de error nunca incluyen el contenido del PEM.
 */
@Injectable()
export class SigningKeysService implements OnModuleInit {
  private readonly logger = new Logger(SigningKeysService.name);

  private signingKey: SigningKey;
  private jwks: Jwks;

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const path = this.config.getOrThrow<string>('JWT_PRIVATE_KEY_FILE');

    const pem = await this.readPem(path);
    const privateKey = await this.importPrivateKey(pem, path);

    // La pública se deriva de la privada: no hay un segundo archivo que
    // pueda quedar desincronizado.
    const { kty, n, e } = await exportJWK(createPublicKey(pem));
    const publicJwk: JWK = { kty, n, e };

    // RFC 7638: hash SHA-256 de los campos obligatorios (e, kty, n).
    const kid = await calculateJwkThumbprint(publicJwk, 'sha256');

    this.signingKey = { key: privateKey, kid };
    this.jwks = Object.freeze({
      keys: [Object.freeze({ ...publicJwk, kid, alg: ALG, use: 'sig' })],
    });

    this.logger.log(`Llave de firma cargada (kid=${kid})`);
  }

  getSigningKey(): SigningKey {
    return this.signingKey;
  }

  getJwks(): Jwks {
    return this.jwks;
  }

  private async readPem(path: string): Promise<string> {
    try {
      return await readFile(path, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'desconocido';
      throw new Error(
        `No se pudo leer la llave privada JWT en "${path}" (${code}). ` +
          'Revisa JWT_PRIVATE_KEY_FILE.',
      );
    }
  }

  private async importPrivateKey(
    pem: string,
    path: string,
  ): Promise<CryptoKey> {
    try {
      return await importPKCS8(pem, ALG);
    } catch {
      // Sin `cause`: el error original podría arrastrar fragmentos del PEM.
      throw new Error(
        `El archivo "${path}" no contiene una llave privada RSA válida en ` +
          `formato PKCS#8 PEM para ${ALG}.`,
      );
    }
  }
}
