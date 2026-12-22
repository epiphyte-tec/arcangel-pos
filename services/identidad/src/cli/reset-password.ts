import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { RecoveryService } from '../recovery/recovery.service';
import { CliModule } from './cli.module';

// Códigos de salida (convención de Unix), los mismos que create-owner:
//   0  éxito, incluida la ayuda pedida con --help.
//   1  error al ejecutar: los argumentos eran válidos, pero el restablecimiento
//      falló (correo inexistente, base caída, variable de entorno faltante...).
//   2  error de uso: opción desconocida u obligatoria faltante. No se intentó nada.
// Así un script que llama al CLI distingue "lo llamé mal" de "falló al hacerlo".
const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;

const USAGE = `
Uso:
  node dist/cli/reset-password.js --email <correo-del-usuario>

  -h, --help  Muestra esta ayuda.

Llave de emergencia: restablece la contraseña de un usuario desde el servidor,
sin iniciar sesión. Es para cuando el dueño olvidó su contraseña y no hay otro
dueño que lo haga por él. Si hay otro dueño activo, lo normal es restablecerla
desde la aplicación (POST /v1/users/{id}/reset-password), que deja registrado
quién lo hizo.

Genera una contraseña temporal, que se muestra una sola vez, quita el bloqueo
por intentos fallidos y cierra todas las sesiones del usuario.
`;

interface CliArgs {
  email: string;
}

/** Qué pidió quien ejecuta el CLI: ayuda, un uso inválido o restablecer. */
type ParsedArgs =
  | { kind: 'help' }
  | { kind: 'usage-error'; message: string }
  | { kind: 'run'; args: CliArgs };

// parseArgs deduce el tipo de cada valor a partir de estas opciones
// (string | undefined, boolean | undefined); por eso no hace falta convertirlos.
function parseCliOptions() {
  return parseArgs({
    options: {
      email: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    // strict: rechaza opciones desconocidas. Un --password falla como error de
    // uso: la contraseña la genera el sistema, nunca se pasa por argumento
    // (quedaría en el historial del shell y en `ps`).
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

  // --help gana sobre todo lo demás: `reset-password --email x --help` muestra
  // la ayuda en lugar de restablecer.
  if (values.help) {
    return { kind: 'help' };
  }

  // trim: un `--email "  "` cuenta como faltante, no como un correo vacío
  // que llegaría a la base.
  const email = values.email?.trim();
  if (!email) {
    return { kind: 'usage-error', message: 'Falta la opción obligatoria --email.' };
  }
  return { kind: 'run', args: { email } };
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

  let app: INestApplicationContext | undefined;
  try {
    // Contexto de Nest sin servidor HTTP: solo el contenedor de dependencias.
    app = await NestFactory.createApplicationContext(CliModule, {
      logger: ['error', 'warn'],
    });

    const result = await app.get(RecoveryService).resetPasswordByEmail(args.email);

    console.log(`
Contraseña restablecida.

  Usuario (userId):    ${result.userId}
  Correo:              ${result.email}
  Rol:                 ${result.role}
  Contraseña temporal: ${result.temporaryPassword}

Se cerraron todas sus sesiones: tendrá que iniciar sesión de nuevo en cada dispositivo.

AVISO: la contraseña temporal solo se muestra esta vez y no se guarda en ningún lado
(en la base solo queda su hash). Cópiala ahora y cámbiala en el primer inicio de sesión.
`);

    if (result.status === 'disabled') {
      // stderr: es una advertencia, no parte de la salida. Si alguien redirige
      // stdout a un archivo, la sigue viendo en la terminal.
      console.error(
        'ADVERTENCIA: el usuario está dado de baja (disabled). La contraseña cambió, ' +
          'pero no podrá iniciar sesión hasta que un dueño lo reactive.',
      );
    }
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
