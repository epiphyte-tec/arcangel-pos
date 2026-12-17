import { HealthModule } from '@arcangel/health';
import { Test, type TestingModule } from '@nestjs/testing';
import { AppModule } from './app.module';
import { ProductsController } from './products/products.controller';

/**
 * Prueba de cableado: detecta un provider sin registrar, un export que falta
 * o un import de módulo olvidado ("Nest can't resolve dependencies of…"),
 * errores que tsc no ve porque la inyección se resuelve al arrancar.
 *
 * No necesita base ni a Identidad:
 * - compile() arma el grafo de módulos y crea los providers (constructores y
 *   factories), pero NO ejecuta onModuleInit; eso lo hace app.init().
 * - La factory de DATABASE exige DATABASE_URL, pero `new Pool()` de pg no
 *   abre conexiones: se conecta hasta la primera consulta.
 * - createRemoteJWKSet no hace ninguna petición, por dos razones:
 *   1. Ni siquiera se llama: la factory de JwtAuthModule solo guarda la
 *      función getKeySet; AccessTokenVerifier la invoca en la primera
 *      verificación de un token.
 *   2. Aunque se llamara, createRemoteJWKSet solo arma el resolvedor; descarga
 *      el JWKS cuando tiene que verificar el primer token.
 *   Por eso Productos arranca aunque Identidad no responda.
 */
describe('AppModule', () => {
  const originalEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    JWKS_URL: process.env.JWKS_URL,
  };
  let moduleRef: TestingModule;
  let fetchSpy: jest.SpyInstance;

  beforeAll(async () => {
    // Puerto 1: si algo intentara conectarse, fallaría de inmediato.
    process.env.DATABASE_URL = 'postgres://x:x@localhost:1/x';
    process.env.JWKS_URL = 'http://localhost:1/.well-known/jwks.json';

    // jose descarga el JWKS con el fetch global: si compile() lo llamara,
    // este espía lo registraría.
    fetchSpy = jest.spyOn(globalThis, 'fetch');

    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
  });

  afterAll(async () => {
    // Ejecuta los hooks de cierre (DatabaseModule cierra el Pool, que no
    // tiene conexiones) y restaura el entorno para otras suites.
    await moduleRef?.close();
    fetchSpy.mockRestore();
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('resuelve ProductsController', () => {
    expect(moduleRef.get(ProductsController)).toBeInstanceOf(ProductsController);
  });

  it('resuelve HealthModule (de @arcangel/health)', () => {
    // El paquete no exporta HealthController, solo el módulo. Si su controller
    // no pudiera recibir DATABASE, compile() ya habría fallado en beforeAll:
    // Nest instancia todos los controllers al compilar.
    expect(moduleRef.get(HealthModule)).toBeInstanceOf(HealthModule);
  });

  it('no descarga el JWKS al compilar', () => {
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
