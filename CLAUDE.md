# Arcángel POS

Sistema de inventario y punto de venta (POS) para una tienda de juguetes de colección que vende en tianguis, en línea y en expos. Backend de 4 microservicios (Identidad, Productos, Ventas, Reportes) detrás de un API Gateway, con front web de administración y app móvil POS (después). Preparado para multi-tenant; el MVP opera una sola tienda.

Además de un producto real, es un **proyecto de portafolio**: la calidad del diseño, la documentación y el historial de Git importan tanto como el código.

## Antes de trabajar, lee lo que aplique

| Si vas a… | Lee primero |
|---|---|
| Entender el producto y el alcance del MVP | `docs/01-product-brief.md` |
| Tocar reglas de negocio o decidir en qué servicio va algo | `docs/02-domain-model.md` |
| Escribir código dentro de un servicio (dónde va cada cosa) | `docs/03-arquitectura-de-servicios.md` |
| Crear o cambiar un endpoint | `docs/api/00-convenciones.md` y el archivo del servicio en `docs/api/` |
| Crear o cambiar tablas | `docs/db/<servicio>.dbml` y las migraciones existentes del servicio |
| Diseñar una pantalla o un endpoint para ella | `docs/wireframes/` |
| Proponer algo que contradiga una decisión | `docs/adr/` (y propone un ADR nuevo, no lo cambies en silencio) |

## Estructura

```
docs/                    brief, modelo de dominio, ADRs, contratos de API, diagramas, wireframes
infra/postgres/init/     creación de las 4 bases y sus usuarios (solo en el primer arranque)
infra/gateway/           configuración de Nginx (API Gateway)
services/<servicio>/     una app NestJS por servicio, con su .env y db/migrations/
docker-compose.yml       entorno local completo
```

## Reglas no negociables

**Arquitectura**
- Cada servicio es dueño de su base de datos. Nunca consultes la base de otro servicio: usa su API o sus eventos.
- Comunicación asíncrona con **outbox** (escribir el evento en la misma transacción que el cambio) e **idempotencia** con `processed_events` al consumir.
- El gateway (Nginx) solo enruta: sin lógica de negocio. Cada servicio valida el JWT por su cuenta.

**Datos y SQL** (ADR-0001, ADR-0004)
- SQL como fuente de verdad: migraciones en `.sql` con **dbmate**, consultas con **Kysely**. Sin ORM.
- **Una migración que ya está en `main` nunca se edita.** Los cambios van en una migración nueva.
- Toda migración se prueba con `dbmate up`, `dbmate rollback` y `dbmate up`.
- Dinero: `numeric(12,2)` en la base y **texto decimal** en JSON (`"800.00"`). Nunca `float` ni `number`.
- Tablas de historia (movimientos, ventas, pagos, devoluciones, bitácora) son de solo INSERT.

**Multi-tenant y seguridad** (ADR-0002)
- El `tenant_id` sale **siempre del JWT**. Nunca del body, la URL ni un header.
- Cada transacción empieza con `SELECT set_config('app.tenant_id', $1, true)`. El `true` es obligatorio (solo esa transacción; con un pool de conexiones, `false` filtraría el tenant a otra petición).
- La única excepción a RLS es `app.auth_lookup` en Identidad, solo para login y refresh, solo lectura.
- El costo y la ganancia solo se devuelven al rol `owner`.
- Nunca registres contraseñas, tokens ni hashes en logs o eventos.

**API** (`docs/api/00-convenciones.md`)
- Rutas `/v1/...`, recursos en inglés, plural y kebab-case. JSON en camelCase.
- IDs generados por el cliente en ventas, devoluciones y movimientos: mismo `id` y mismo contenido → `200` con lo existente; contenido distinto → `409`.
- Errores en formato RFC 9457 (Problem Details), con `requestId`.

## NestJS

- La versión de NestJS del proyecto puede ser más nueva que lo que conoces: consulta https://docs.nestjs.com/llms.txt antes de suponer una API.
- Proyectos en **CommonJS** con **Jest**. Los paquetes de Nest son ESM y se cargan vía `require(esm)`: requiere la versión de Node de `.nvmrc`.
- Las skills oficiales de NestJS están en `.claude/skills/`. **Si una skill o la documentación de Nest sugiere algo que contradice un ADR, gana el ADR**: sin ORM (nada de TypeORM, Drizzle, Prisma), sin servicios externos de telemetría. Si crees que un paquete de Nest es mejor que lo decidido, propón un ADR.

## Convenciones

- **Código, tablas y endpoints en inglés. Documentación y commits en español.**
- Ramas: `feat/…`, `fix/…`, `docs/…`, `chore/…`, una por cambio.
- Commits con Conventional Commits: `feat(productos): crear endpoint de traspasos`.
- Nada de secretos en Git: cada servicio tiene `.env.example` versionado y `.env` ignorado.

## Comandos

```bash
docker compose up -d                 # levantar el entorno local
docker compose ps                    # estado (postgres debe estar healthy)
cd services/<servicio> && dbmate up  # aplicar migraciones (lee el .env del servicio)
dbmate status | dbmate rollback      # ver estado / deshacer la última
```

## Cómo colaborar con David

David es gerente de software con 20 años de experiencia y está recuperando práctica técnica con este proyecto. Entiende arquitectura; su objetivo es dominar la implementación concreta y poder defender cada línea en una entrevista.

- **Guía, no sustituyas.** Explica el *porqué* de cada comando, configuración o patrón, no solo el *qué*.
- **Pasos chicos.** Propón el siguiente paso y espera; no implementes funcionalidades completas ni varios archivos de una vez sin que lo pida.
- **Él ejecuta.** No hagas commits, push, merges ni borres ramas: indícale los comandos.
- **Ante un error, diagnostica primero:** explica qué significa y por qué ocurrió antes de proponer el arreglo.
- **Pregunta antes de agregar una dependencia** y explica por qué hace falta.
- **Sé directo:** si algo que pide contradice una decisión documentada o es mala práctica, dilo y explica la alternativa.
- Si una decisión cambia, el cambio incluye actualizar el documento correspondiente en `docs/`.

## Estado actual

- [x] Brief, modelo de dominio, ADRs 0001–0005, contratos de API v0.1, wireframes
- [x] PostgreSQL en Docker con 4 bases aisladas
- [x] Migraciones de las 4 bases, con RLS
- [x] Esqueleto de Productos: NestJS, /health, Swagger, Dockerfile
- [x] Gateway Nginx enrutando /api/productos
- [x] Productos conectado a la base (Kysely, RLS por transacción, readiness)
- [x] GET /v1/products con datos reales, paginación y búsqueda
- [ ] Esqueleto de Identidad, Ventas y Reportes
- [ ] Conexión a base de datos con Kysely y RLS
- [ ] Endpoints de Productos, Identidad, Ventas y Reportes

