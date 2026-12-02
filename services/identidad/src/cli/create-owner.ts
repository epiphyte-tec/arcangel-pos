import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { OnboardingService } from '../onboarding/onboarding.service';
import { CliModule } from './cli.module';

const USAGE = `
Uso:
  node dist/cli/create-owner.js \\
    --tenant-name "<nombre de la tienda>" \\
    --slug <slug-de-la-tienda> \\
    --email <correo-del-dueño> \\
    --name "<nombre del dueño>" \\
    [--tenant-id <uuid>]

La contraseña temporal se genera automáticamente y se muestra una sola vez.
`;

interface CliArgs {
  tenantName: string;
  slug: string;
  email: string;
  name: string;
  tenantId?: string;
}

/** Regresa los argumentos, o null si faltan obligatorios o hay alguno desconocido. */
function readArgs(): CliArgs | null {
  let values: Record<string, string | undefined>;
  try {
    // strict: rechaza opciones desconocidas (p. ej. un intento de pasar --password).
    ({ values } = parseArgs({
      options: {
        'tenant-name': { type: 'string' },
        slug: { type: 'string' },
        email: { type: 'string' },
        name: { type: 'string' },
        'tenant-id': { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    console.error((error as Error).message);
    return null;
  }

  const { 'tenant-name': tenantName, slug, email, name, 'tenant-id': tenantId } = values;
  if (!tenantName || !slug || !email || !name) {
    return null;
  }
  return { tenantName, slug, email, name, tenantId };
}

async function main(): Promise<void> {
  const args = readArgs();
  if (!args) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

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
    process.exitCode = 1;
  } finally {
    // Cierra el contexto: dispara onApplicationShutdown y libera el pool de conexiones.
    await app?.close();
  }
}

void main();
