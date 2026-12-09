import {
  createLocalJWKSet,
  exportJWK,
  exportSPKI,
  generateKeyPair,
  SignJWT,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import { AccessTokenVerifier } from './access-token.verifier';
import { InvalidAccessTokenError } from './errors';
import type { JwtAuthModuleOptions } from './jwt-auth.options';

const KID = 'test-kid';
const ISSUER = 'arcangel-identidad';
const AUDIENCE = 'arcangel-api';

const validClaims = {
  tenant_id: '0193a1b2-0000-7000-8000-0000000000aa',
  role: 'owner',
  sid: '0193a1b2-0000-7000-8000-0000000000f0',
};
const USER_ID = '0193a1b2-0000-7000-8000-000000000001';

describe('AccessTokenVerifier', () => {
  let privateKey: CryptoKey;
  let publicKey: CryptoKey;
  let keySet: JWTVerifyGetKey;
  let getKeySet: jest.Mock<JWTVerifyGetKey, []>;
  let verifier: AccessTokenVerifier;

  /**
   * Firma un token como lo haría TokenService. Cada prueba cambia solo lo
   * que quiere romper: claims, emisor, audiencia, vencimiento o la llave.
   */
  async function sign({
    claims = validClaims as JWTPayload,
    issuer = ISSUER,
    audience = AUDIENCE,
    expiresAt = '15m' as string | number,
    key = privateKey,
  } = {}): Promise<string> {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: KID, typ: 'JWT' })
      .setSubject(USER_ID)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(expiresAt)
      .sign(key);
  }

  beforeAll(async () => {
    // extractable: true para poder exportar la pública (JWK y SPKI).
    ({ privateKey, publicKey } = await generateKeyPair('RS256', {
      extractable: true,
    }));
    const jwk = { ...(await exportJWK(publicKey)), kid: KID, alg: 'RS256', use: 'sig' };
    keySet = createLocalJWKSet({ keys: [jwk] });
  });

  beforeEach(() => {
    getKeySet = jest.fn(() => keySet);
    const options: JwtAuthModuleOptions = {
      issuer: ISSUER,
      audience: AUDIENCE,
      getKeySet,
    };
    verifier = new AccessTokenVerifier(options);
  });

  it('token válido: regresa el AuthenticatedUser', async () => {
    await expect(verifier.verify(await sign())).resolves.toEqual({
      userId: USER_ID,
      tenantId: validClaims.tenant_id,
      role: 'owner',
      sessionId: validClaims.sid,
    });
  });

  it('firmado con otra llave (mismo kid): InvalidAccessTokenError', async () => {
    const other = await generateKeyPair('RS256');
    await expect(
      verifier.verify(await sign({ key: other.privateKey })),
    ).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it('iss distinto: InvalidAccessTokenError', async () => {
    await expect(
      verifier.verify(await sign({ issuer: 'otro-emisor' })),
    ).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it('aud distinta: InvalidAccessTokenError', async () => {
    await expect(
      verifier.verify(await sign({ audience: 'otra-api' })),
    ).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it('vencido: InvalidAccessTokenError', async () => {
    const oneMinuteAgo = Math.floor(Date.now() / 1000) - 60;
    await expect(
      verifier.verify(await sign({ expiresAt: oneMinuteAgo })),
    ).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it('role desconocido con firma válida: InvalidAccessTokenError', async () => {
    // jwtVerify lo acepta (requiredClaims solo exige que exista);
    // lo rechaza la validación de forma.
    await expect(
      verifier.verify(await sign({ claims: { ...validClaims, role: 'admin' } })),
    ).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it('sin sid: InvalidAccessTokenError', async () => {
    const { sid: _omitted, ...withoutSid } = validClaims;
    await expect(
      verifier.verify(await sign({ claims: withoutSid })),
    ).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it('HS256 con la llave pública como secreto (confusión de algoritmos): InvalidAccessTokenError', async () => {
    // El ataque: el atacante conoce la llave pública (es pública) y la usa
    // como secreto HMAC. Un verificador que respetara el `alg` del token
    // aceptaría la firma. Con algorithms: ['RS256'] se rechaza antes de
    // buscar llave.
    const publicPem = await exportSPKI(publicKey);
    const forged = await new SignJWT(validClaims)
      .setProtectedHeader({ alg: 'HS256', kid: KID, typ: 'JWT' })
      .setSubject(USER_ID)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(publicPem));

    await expect(verifier.verify(forged)).rejects.toBeInstanceOf(
      InvalidAccessTokenError,
    );
  });

  it('HS256 con un resolvedor de llaves ingenuo: algorithms es la única barrera', async () => {
    // El caso anterior también lo frena createLocalJWKSet, que para HS256
    // busca una llave simétrica (kty 'oct') y no la encuentra. Aquí se aísla
    // la defensa: un resolvedor que obedece al `alg` del token y entrega la
    // llave pública como secreto HMAC. Sin algorithms: ['RS256'], este token
    // falsificado pasaría la verificación.
    const publicPem = await exportSPKI(publicKey);
    const secret = new TextEncoder().encode(publicPem);
    const naiveKeySet = (async (header: { alg?: string }) =>
      header.alg === 'HS256' ? secret : publicKey) as unknown as JWTVerifyGetKey;
    const naiveVerifier = new AccessTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      getKeySet: () => naiveKeySet,
    });
    const forged = await new SignJWT(validClaims)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(USER_ID)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime('15m')
      .sign(secret);

    await expect(naiveVerifier.verify(forged)).rejects.toBeInstanceOf(
      InvalidAccessTokenError,
    );
  });

  it('pide el conjunto de llaves una sola vez, en la primera verificación', async () => {
    expect(getKeySet).not.toHaveBeenCalled(); // perezoso: no al construir

    await verifier.verify(await sign());
    await verifier.verify(await sign());

    expect(getKeySet).toHaveBeenCalledTimes(1);
  });
});
