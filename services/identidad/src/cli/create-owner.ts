import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { OnboardingService } from '../onboarding/onboarding.service';
import { CliModule } from './cli.module';

// Códigos de salida (convención de Unix):
//   0  éxito, incluida la ayuda pedida con --help.
//   1  error al ejecutar: los argumentos eran válidos, pero crear la tienda falló
//      (base caída, slug o correo repetido, variable de entorno faltante...).
//   2  error de uso: opción desconocida u obligatoria faltante. No se intentó nada.
// Así un script que llama al CLI distingue "lo llamé mal" de "falló al hacerlo".
const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;

const USAGE = `
Uso:
  node dist/cli/create-owner.js \\
    --tenant-name "<nombre de la tienda>" \\
    --slug <slug-de-la-tienda> \\
    --email <correo-del-dueño> \\
    --name "<nombre del dueño>" \\
    [--tenant-id <uuid>]

  -h, --help  Muestra esta ayuda.

La contraseña temporal se genera automáticamente y se muestra una sola vez.
`;

interface CliArgs {
  tenantName: string;
  slug: string;
  email: string;
  name: string;
  tenantId?: string;
}

/** Qué pidió quien ejecuta el CLI: ayuda, un uso inválido o crear la tienda. */
type ParsedArgs =
  | { kind: 'help' }
  | { kind: 'usage-error'; message: string }
  | { kind: 'run'; args: CliArgs };

// parseArgs deduce el tipo de cada valor a partir de estas opciones
// (string | undefined, boolean | undefined); por eso no hace falta convertirlos.
function parseCliOptions() {
  return parseArgs({
    options: {
      'tenant-name': { type: 'string' },
      slug: { type: 'string' },
      email: { type: 'string' },
      name: { type: 'string' },
      'tenant-id': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    // strict: rechaza opciones desconocidas (p. ej. un intento de pasar --password).
    strict: true,
    allowPositionals: false,
  });
}

function readArgs(): ParsedArgs {
  let values: ReturnType<typeof parseCliOptions>['values'];
  try {
    ({ values } = parseCliOptions());
  } catch (error) {
    return { kind: 'usage-error', message: (error as Error).message };
  }

  // --help gana sobre todo lo demás: `create-owner --slug x --help` muestra la
  // ayuda en lugar de quejarse de las opciones que faltan.
  if (values.help) {
    return { kind: 'help' };
  }

  const { 'tenant-name': tenantName, slug, email, name, 'tenant-id': tenantId } = values;

  if (!tenantName || !slug || !email || !name) {
    return {
      kind: 'usage-error',
      message: 'Faltan opciones obligatorias: --tenant-name, --slug, --email y --name.',
    };
  }
  return { kind: 'run', args: { tenantName, slug, email, name, tenantId } };
}

async function main(): Promise<void> {
  const parsed = readArgs();

  // La ayuda y los errores de uso se resuelven ANTES de crear el contexto de
  // Nest: no necesitan base de datos ni variables de entorno.
  if (parsed.kind === 'help') {
    // stdout: es la salida pedida (se puede redirigir o pasar a `less`).
    console.log(USAGE);
    process.exitCode = EXIT_OK;
    return;
  }
  if (parsed.kind === 'usage-error') {
    // stderr: es un diagnóstico, no la salida del programa.
    console.error(parsed.message);
    console.error(USAGE);
    process.exitCode = EXIT_USAGE;
    return;
  }
  const { args } = parsed;

  // Sin contraseña por argumento: quedaría en el historial del shell y en `ps`.
  // 18 bytes aleatorios = 144 bits de entropía = 24 caracteres base64url.
  const temporaryPassword = randomBytes(18).toString('base64url');

  let app: INestApplicationContext | undefined;
  try {
    // Contexto de Nest sin servidor HTTP: solo el contenedor de dependencias.
    app = await NestFactory.createApplicationContext(CliModule, {
      logger: ['error', 'warn'],
    });

    const result = await app.get(OnboardingService).createTenantWithOwner({
      tenantId: args.tenantId,
      tenantName: args.tenantName,
      slug: args.slug,
      ownerEmail: args.email,
      ownerName: args.name,
      password: temporaryPassword,
    });

    console.log(`
Tienda y dueño creados.

  Tienda (tenantId):   ${result.tenantId}
  Usuario (userId):    ${result.userId}
  Correo:              ${result.email}
  Contraseña temporal: ${temporaryPassword}

AVISO: la contraseña temporal solo se muestra esta vez y no se guarda en ningún lado
(en la base solo queda su hash). Cópiala ahora y cámbiala en el primer inicio de sesión.
`);
  } catch (error) {
    // Solo el mensaje: el stack no le sirve a quien opera el script.
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = EXIT_FAILURE;
  } finally {
    // Cierra el contexto: dispara onApplicationShutdown y libera el pool de conexiones.
    await app?.close();
  }
}

void main();
