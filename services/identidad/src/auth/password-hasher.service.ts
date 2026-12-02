import { Injectable } from '@nestjs/common';
import { hash, verify, type Algorithm, type Options } from '@node-rs/argon2';

/**
 * `Algorithm` es un `const enum` ambiental: en runtime el objeto está vacío y,
 * con `isolatedModules`, TypeScript no permite leer sus miembros. Usamos el
 * valor numérico documentado en el .d.ts (Argon2id = 2) para fijarlo de forma
 * explícita en lugar de depender del default de la librería.
 */
const ARGON2ID = 2 as Algorithm;

/**
 * Parámetros de Argon2id según la recomendación de OWASP (Password Storage
 * Cheat Sheet): m=19456 (19 MiB), t=2, p=1.
 * https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id
 */
const ARGON2_OPTIONS: Options = {
  algorithm: ARGON2ID,
  memoryCost: 19456, // KiB
  timeCost: 2, // iteraciones
  parallelism: 1, // hilos
};

@Injectable()
export class PasswordHasher {
  hash(password: string): Promise<string> {
    return hash(password, ARGON2_OPTIONS);
  }

  /**
   * Regresa `false` si la contraseña no coincide o si el hash está mal formado.
   * Para quien llama, un hash corrupto equivale a "credenciales inválidas":
   * no debe convertirse en un 500 ni revelar detalles en la respuesta.
   */
  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await verify(hash, password);
    } catch {
      return false;
    }
  }
}
