import { Test, type TestingModule } from '@nestjs/testing';
import { SigningKeysService } from '../keys/signing-keys.service';
import { OnboardingService } from '../onboarding/onboarding.service';
import { RecoveryService } from '../recovery/recovery.service';
import { CliModule } from './cli.module';

/**
 * Prueba de cableado del CLI (create-owner), aparte de la de AppModule.
 *
 * Por qué hace falta: CliModule es OTRA raíz de módulos, con su propia lista
 * de imports (ConfigModule, DatabaseModule, OnboardingModule), y no pasa por
 * AppModule. Que AppModule compile no dice nada de CliModule. Si OnboardingModule
 * gana una dependencia que solo AppModule provee (un módulo global, por ejemplo),
 * la API sigue arrancando y app.module.spec.ts sigue en verde, pero el CLI falla
 * con "Nest can't resolve dependencies of…", y eso se descubre hasta el día en
 * que alguien da de alta una tienda.
 *
 * Igual que en app.module.spec.ts, no necesita base: compile() crea los
 * providers, pero `new Pool()` de pg no abre conexiones hasta la primera
 * consulta, así que basta una DATABASE_URL falsa.
 */
describe('CliModule', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let moduleRef: TestingModule;

  beforeAll(async () => {
    // Puerto 1: si algo intentara conectarse, fallaría de inmediato.
    process.env.DATABASE_URL = 'postgres://x:x@localhost:1/x';

    moduleRef = await Test.createTestingModule({
      imports: [CliModule],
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

  it('resuelve OnboardingService', () => {
    // strict: false porque OnboardingService vive en OnboardingModule, un
    // módulo importado, y no en el módulo raíz de la prueba.
    expect(moduleRef.get(OnboardingService, { strict: false })).toBeInstanceOf(
      OnboardingService,
    );
  });

  it('resuelve RecoveryService e inicia sin la llave JWT (AuthDataModule, no AuthModule)', async () => {
    // RecoveryService necesita AuthRepository. Si RecoveryModule importara
    // AuthModule en lugar de AuthDataModule, arrastraría KeysModule, y el CLI
    // exigiría la llave privada JWT para restablecer una contraseña.
    //
    // compile() no basta para detectarlo: SigningKeysService lee la llave en
    // onModuleInit, y ese hook solo corre con init(). Por eso este caso crea
    // su propio módulo y lo inicia. La variable apunta a una ruta inexistente
    // en vez de borrarse: ConfigModule la volvería a cargar desde .env (las
    // variables ya definidas en process.env tienen prioridad sobre .env).
    const originalKeyFile = process.env.JWT_PRIVATE_KEY_FILE;
    process.env.JWT_PRIVATE_KEY_FILE = '/no-existe/jwt-private.pem';

    let cliRef: TestingModule | undefined;
    try {
      cliRef = await Test.createTestingModule({ imports: [CliModule] }).compile();
      await cliRef.init(); // fallaría aquí si SigningKeysService estuviera en el grafo

      expect(cliRef.get(RecoveryService, { strict: false })).toBeInstanceOf(RecoveryService);
      // Y la prueba directa: KeysModule no forma parte del CLI.
      expect(() => cliRef?.get(SigningKeysService, { strict: false })).toThrow();
    } finally {
      await cliRef?.close();
      if (originalKeyFile === undefined) {
        delete process.env.JWT_PRIVATE_KEY_FILE;
      } else {
        process.env.JWT_PRIVATE_KEY_FILE = originalKeyFile;
      }
    }
  });
});
