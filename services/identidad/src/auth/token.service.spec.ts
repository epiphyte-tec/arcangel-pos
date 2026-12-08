import { ConfigService } from '@nestjs/config';
import { decodeProtectedHeader, generateKeyPair, jwtVerify } from 'jose';
import { SigningKeysService } from '../keys/signing-keys.service';
import { TokenService } from './token.service';

describe('TokenService', () => {
  const kid = 'test-kid';
  let publicKey: CryptoKey;
  let service: TokenService;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    publicKey = pair.publicKey;

    // Objeto falso: solo implementa lo que TokenService usa.
    const signingKeys = {
      getSigningKey: () => ({ key: pair.privateKey, kid }),
    } as unknown as SigningKeysService;

    // ConfigService vacío: se usan los valores por defecto.
    service = new TokenService(signingKeys, new ConfigService({}));
  });

  describe('issueAccessToken', () => {
    const input = {
      userId: '0193a1b2-0000-7000-8000-000000000001',
      tenantId: '0193a1b2-0000-7000-8000-0000000000aa',
      role: 'owner' as const,
      sessionId: '0193a1b2-0000-7000-8000-0000000000f0',
    };

    it('firma un JWT verificable con la llave pública', async () => {
      const { token, expiresIn } = await service.issueAccessToken(input);

      await expect(
        jwtVerify(token, publicKey, {
          issuer: 'arcangel-identidad',
          audience: 'arcangel-api',
          algorithms: ['RS256'],
        }),
      ).resolves.toBeDefined();
      expect(expiresIn).toBe(900);
    });

    it('pone alg, kid y typ en el encabezado', async () => {
      const { token } = await service.issueAccessToken(input);

      expect(decodeProtectedHeader(token)).toEqual({
        alg: 'RS256',
        kid,
        typ: 'JWT',
      });
    });

    it('incluye los claims esperados y dura 900 segundos', async () => {
      const { token } = await service.issueAccessToken(input);
      const { payload } = await jwtVerify(token, publicKey);

      expect(payload).toMatchObject({
        sub: input.userId,
        tenant_id: input.tenantId,
        role: input.role,
        sid: input.sessionId,
        iss: 'arcangel-identidad',
        aud: 'arcangel-api',
      });
      expect(payload.jti).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      expect(payload.exp! - payload.iat!).toBe(900);
    });

    it('un token firmado con otra llave no pasa la verificación', async () => {
      const otherPair = await generateKeyPair('RS256');
      const forger = new TokenService(
        { getSigningKey: () => ({ key: otherPair.privateKey, kid }) } as unknown as SigningKeysService,
        new ConfigService({}),
      );
      const { token } = await forger.issueAccessToken(input);

      await expect(jwtVerify(token, publicKey)).rejects.toThrow();
    });


  });

  describe('refresh token', () => {
    it('genera un hash SHA-256 de 64 caracteres hexadecimales', () => {
      const { tokenHash } = service.createRefreshToken();

      expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('hashRefreshToken(token) coincide con el hash generado', () => {
      const { token, tokenHash } = service.createRefreshToken();

      expect(service.hashRefreshToken(token)).toBe(tokenHash);
    });
  });
});
