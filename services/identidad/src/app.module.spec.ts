import { Test, type TestingModule } from '@nestjs/testing';
import { AppModule } from './app.module';
import { AuthController } from './auth/auth.controller';
import { MeController } from './me/me.controller';

/**
 * Prueba de cableado: detecta un provider sin registrar, un export que falta
 * o un import de módulo olvidado ("Nest can't resolve dependencies of…"),
 * errores que tsc no ve porque la inyección se resuelve al arrancar.
 *
 * No necesita base ni llave JWT:
 * - compile() arma el grafo de módulos y crea los providers (constructores y
 *   factories), pero NO ejecuta onModuleInit; eso lo hace app.init(). Por eso
 *   SigningKeysService no intenta leer JWT_PRIVATE_KEY_FILE.
 * - La factory de DATABASE sí corre y exige DATABASE_URL, pero `new Pool()`
 *   de pg no abre conexiones: se conecta hasta la primera consulta. Una URL
 *   falsa basta, y ninguna consulta se ejecuta aquí.
 */
describe('AppModule', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let moduleRef: TestingModule;

  beforeAll(async () => {
    // Puerto 1: si algo intentara conectarse, fallaría de inmediato.
    process.env.DATABASE_URL = 'postgres://x:x@localhost:1/x';

    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
  });

  afterAll(async () => {
    // Ejecuta los hooks de cierre (DatabaseModule cierra el Pool, que no
    // tiene conexiones) y restaura el entorno para otras suites.
    await moduleRef?.close();
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it('resuelve MeController', () => {
    expect(moduleRef.get(MeController)).toBeInstanceOf(MeController);
  });

  it('resuelve AuthController', () => {
    expect(moduleRef.get(AuthController)).toBeInstanceOf(AuthController);
  });
});
