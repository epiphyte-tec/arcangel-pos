import { Public } from '@arcangel/auth';
import { DATABASE } from '@arcangel/database';
import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { sql, type Kysely } from 'kysely';

/**
 * Salud del servicio, en dos preguntas distintas:
 *
 * - Liveness (GET /health): ¿el proceso está vivo y responde? No toca nada
 *   externo. Si falla, el proceso está colgado o muerto y la única salida es
 *   reiniciarlo.
 * - Readiness (GET /health/ready): ¿puede atender peticiones ahora mismo?
 *   Revisa sus dependencias (la base). Si falla, el proceso está bien pero no
 *   debe recibir tráfico todavía; reiniciarlo no arregla una base caída.
 *
 * El HEALTHCHECK del Dockerfile usa /health, no /health/ready: Docker marca
 * el contenedor como unhealthy y un orquestador lo reinicia. Si usara
 * readiness, una caída de Postgres haría que se reiniciaran TODOS los
 * servicios a la vez, sin arreglar nada y agregando carga justo cuando la base
 * intenta recuperarse. /health/ready es para quien decide a quién mandar
 * tráfico (un balanceador o el readinessProbe de Kubernetes).
 *
 * @Public(): ni el orquestador ni el balanceador tienen un access token.
 * VERSION_NEUTRAL: es infraestructura, no parte de la API versionada (/health,
 * no /v1/health).
 */
@Public()
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  // Kysely<unknown>: solo ejecuta `select 1`, no necesita las tablas del servicio.
  constructor(@Inject(DATABASE) private readonly db: Kysely<unknown>) {}

  /** Liveness: el proceso está vivo. No toca dependencias externas. */
  @Get()
  check() {
    return { status: 'ok' };
  }

  /** Readiness: el servicio puede atender peticiones (la base responde). */
  @Get('ready')
  async ready() {
    try {
      await sql`select 1`.execute(this.db);
      return { status: 'ok', database: 'ok' };
    } catch {
      // Sin el error original: no se exponen host, usuario ni detalles de la conexión.
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'unreachable',
      });
    }
  }
}
