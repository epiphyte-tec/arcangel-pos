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
| Agregar una dependencia o código compartido entre servicios | `docs/adr/0006-monorepo-npm-workspaces.md` |

## Estructura

```
docs/                    brief, modelo de dominio, ADRs, contratos de API, diagramas, wireframes
infra/postgres/init/     creación de las 4 bases y sus usuarios (solo en el primer arranque)
infra/gateway/           configuración de Nginx (API Gateway)
packages/                código compartido entre servicios (npm workspaces, ADR-0006)
packages/auth/           validación de JWT compartida: verificador, guard global, @Public(), @CurrentUser(), @Roles()
services/<servicio>/     una app NestJS por servicio, con su .env, db/migrations/, scripts/ 
Dockerfile               imagen de cualquier servicio (--build-arg SERVICE=<servicio>)
package.json             raíz del monorepo: workspaces y scripts globales; lockfile único
docker-compose.yml       entorno local completo (los builds usan la raíz como contexto)
docker-compose.test.yml  Postgres desechable para las pruebas de integración (puerto 5433, datos en memoria)
packages/database/       conexión Kysely (DatabaseModule), withTenant, outbox (OutboxModule, OutboxRepository) e isUniqueViolation
packages/health/         /health (liveness) y /health/ready (readiness)
packages/http/           configureApp (validación, versionado, trust proxy) y @OptionalNotNull()
packages/problem-details/ errores RFC 9457 con requestId
packages/testing/        herramientas de las pruebas de integración contra Postgres (solo desarrollo)
```

## Reglas no negociables

**Arquitectura**
- Cada servicio es dueño de su base de datos. Nunca consultes la base de otro servicio: usa su API o sus eventos.
- Comunicación asíncrona con **outbox** (escribir el evento en la misma transacción que el cambio) e **idempotencia** con `processed_events` al consumir.
- El gateway (Nginx) solo enruta: sin lógica de negocio. Cada servicio valida el JWT por su cuenta.
- El código que usan dos o más servicios vive en `packages/`, nunca copiado. Las dependencias se instalan **desde la raíz**: hay un solo `package-lock.json` (ADR-0006).
- `@arcangel/testing` va siempre en `devDependencies`, y nada en `src/` de un servicio lo importa: es solo para las pruebas y la imagen de producción no lo incluye.

**Datos y SQL** (ADR-0001, ADR-0004)
- SQL como fuente de verdad: migraciones en `.sql` con **dbmate**, consultas con **Kysely**. Sin ORM.
- **Una migración que ya está en `main` nunca se edita.** Los cambios van en una migración nueva.
- Toda migración se prueba con `dbmate up`, `dbmate rollback` y `dbmate up`. En Identidad, CI ya lo hace en cada pull request.
- Lo que depende de RLS, bloqueos o atomicidad se prueba contra Postgres real (`*.int-spec.ts`), no con mocks, y siempre con el rol del servicio, nunca con `postgres` (un superusuario se salta RLS).
- Dinero: `numeric(12,2)` en la base y **texto decimal** en JSON (`"800.00"`). Nunca `float` ni `number`.
- Tablas de historia (movimientos, ventas, pagos, devoluciones, bitácora) son de solo INSERT.
- Unicidad: intentar el INSERT y traducir el error con `isUniqueViolation`; nunca buscar antes (RLS oculta las filas de otras tiendas y otra petición podría ganar).

**Patrones de servicios** (`docs/03-arquitectura-de-servicios.md`)
- Los repositories no abren transacciones ni deciden reglas: reciben `trx`. Las abre el service con `withTenant` (o `withAuthLookup`, solo en Identidad).
- Además de RLS, las consultas filtran explícitamente por `tenant_id` (defensa en profundidad).
- **Nada lento dentro de una transacción**: Argon2, llamadas HTTP o firmas van fuera, para no retener conexiones del pool.
- **Los errores que deben dejar rastro se lanzan después del commit.** Si se lanzan dentro del callback de la transacción, el rollback borra el contador, el evento o la revocación.
- Contadores y "usar una sola vez": un solo `UPDATE` condicional y atómico (`... WHERE used_at IS NULL`), nunca "leer y luego escribir".
- Un `UPDATE` que debe afectar una fila y afecta 0 es un error de programación (probablemente RLS ocultó la fila): lánzalo, no lo ignores.
- Respuestas con **allow-list explícita** en el controller: nunca devolver la fila de la base tal cual.
- Los servicios lanzan errores de dominio (`auth.errors.ts`); el controller los traduce a HTTP.
- Campos opcionales de un PATCH: `@OptionalNotNull()`, no `@IsOptional()` (que deja pasar null). Para saber si un campo vino, compara con `undefined`; `Object.keys(dto)` siempre trae todos.
- La fecha de un evento (`updatedAt`) se toma después del UPDATE, no del `updated_at` de la fila: `now()` es el inicio de la transacción.
- Un módulo importa solo lo que usa, y solo puede inyectar lo que otro módulo **exporta**.
- Orden de bloqueos: tienda, usuario, tokens. Nunca al revés (deadlock).
- Para saber si dos ids son el mismo, compara con el id de la fila que regresó la base, nunca con el que mandó el cliente: un UUID en mayúsculas es igual para Postgres, pero no para `===`.

**Multi-tenant y seguridad** (ADR-0002)
- El `tenant_id` sale **siempre del JWT**. Nunca del body, la URL ni un header.
- Cada transacción empieza con `SELECT set_config('app.tenant_id', $1, true)`. El `true` es obligatorio (solo esa transacción; con un pool de conexiones, `false` filtraría el tenant a otra petición).
- La única excepción a RLS es `app.auth_lookup` en Identidad, solo para login, refresh, logout y el CLI `reset-password` (busca por correo), solo lectura.
- El costo y la ganancia solo se devuelven al rol `owner`. La condición siempre es `role === 'owner'`, nunca `role !== 'seller'` (un rol nuevo no debe ver el costo por omisión).
- Nunca registres contraseñas, tokens ni hashes en logs o eventos.
- **Todo endpoint exige JWT por defecto** (guard global de `@arcangel/auth`). Los públicos se marcan explícitamente con `@Public()`; hoy solo: health, JWKS, login, refresh y logout.
- El verificador JWT fija `algorithms: ['RS256']`, y valida `iss`, `aud`, `exp` y la forma de los claims. Nunca aceptes el `alg` que trae el token.
- Errores de autenticación: siempre el mismo mensaje, sin importar la causa (no revelar si el correo existe ni por qué falló un token).
- Autorización con `@Roles()` en la CLASE del controller de administración. Sin `@Roles()`, cualquier usuario autenticado entra.
- El rol del token puede tener hasta 15 min de atraso. Toda escritura de administración de usuarios verifica al actor en la base, dentro de la misma transacción: las altas usan `lockActiveOwner` (`FOR SHARE`); toda operación sobre un usuario existente usa `lockForAdmin` (bloquea tienda, actor y usuario, en ese orden).

**API** (`docs/api/00-convenciones.md`)
- Rutas `/v1/...`, recursos en inglés, plural y kebab-case. JSON en camelCase.
- IDs generados por el cliente en ventas, devoluciones y movimientos: mismo `id` y mismo contenido → `200` con lo existente; contenido distinto → `409`.
- Errores en formato RFC 9457 (Problem Details), con `requestId`.

## NestJS

- La versión de NestJS del proyecto puede ser más nueva que lo que conoces: consulta https://docs.nestjs.com/llms.txt antes de suponer una API.
- Proyectos en **CommonJS** con **Jest**. Los paquetes de Nest son ESM y se cargan vía `require(esm)`: requiere la versión de Node de `.nvmrc`.
- Las skills oficiales de NestJS están en `.claude/skills/`. **Si una skill o la documentación de Nest sugiere algo que contradice un ADR, gana el ADR**: sin ORM (nada de TypeORM, Drizzle, Prisma), sin servicios externos de telemetría. Si crees que un paquete de Nest es mejor que lo decidido, propón un ADR.

## Convenciones

- **Código, tablas, endpoints y títulos de commit en inglés. Documentación y cuerpo de los commits en español.**
- Ramas: `feat/…`, `fix/…`, `docs/…`, `chore/…`, una por cambio.
- Commits con Conventional Commits: `feat(productos): add stock transfer endpoint`.
- Nada de secretos en Git: cada servicio tiene `.env.example` versionado y `.env` ignorado.
- README principal en inglés (`README.md`) con versión en español (`README.es.md`); el resto de la documentación, en español.
- El lint corre con --deny-warnings: cero advertencias. Una supresión va en la línea exacta y con su motivo.

## Comandos

```bash
npm install                                 # desde la RAÍZ: instala todos los workspaces
npm install <paquete> -w <servicio>         # agregar una dependencia a un servicio (ej. -w productos)
npm run build | npm test | npm run lint     # desde la raíz: todos los workspaces, en orden
npm run build -w @arcangel/auth             # recompilar el paquete (los servicios usan su dist/)

docker compose up -d                        # levantar el entorno local
docker compose ps                           # estado (todo debe estar healthy)
docker compose up -d --build <servicio>     # reconstruir solo lo que cambió (el contenedor corre la imagen, no tu src/)
docker compose logs <servicio> --tail 60    # primer paso si un contenedor queda unhealthy

cd services/<servicio> && dbmate up         # aplicar migraciones (lee el .env del servicio)
dbmate status | dbmate rollback             # ver estado / deshacer la última

services/*/scripts/smoke-*.sh               # pruebas de humo (solo imprimen códigos HTTP, nunca tokens)

npm run test:db:up                          # Postgres de prueba en el 5433 (desechable, en memoria)
npm run test:integration                    # migra la base de prueba y corre los *.int-spec.ts
npm run test:db:down                        # apagarlo (sus datos desaparecen)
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

### Hecho
- [x] Brief, modelo de dominio, ADRs 0001–0006, contratos de API v0.1, wireframes
- [x] PostgreSQL en Docker: 4 bases aisladas, migraciones con dbmate y RLS en todas
- [x] Gateway Nginx: enrutamiento, `X-Request-Id`, límites de peticiones (`api` y `login`) con 429, re-resolución DNS de los upstream
- [x] Monorepo con npm workspaces; imágenes construidas desde la raíz (ADR-0006)
- [x] **`@arcangel/auth`:** verificador JWT (RS256, `iss`, `aud`, `exp`, forma de claims), guard global, `@Public()`, `@CurrentUser()`, `@Roles()` con `RolesGuard`; fuente de llaves configurable (JWKS local o remoto); 22 pruebas
- [x] **Identidad, autenticación:**
  - Llave RS256 como Docker secret, JWKS público en `/.well-known/jwks.json`
  - CLI `create-owner` para dar de alta la tienda inicial
  - `POST /v1/auth/login`: Argon2id, tiempo igualado, bloqueo tras 5 intentos, bitácora `auth_events`
  - `POST /v1/auth/refresh`: rotación con detección de reúso (revoca la familia)
  - `POST /v1/auth/logout` idempotente
  - `GET /v1/me`, `POST /v1/me/password` (revoca las demás sesiones, conserva la actual por `sid`)
- [x] **Identidad, administración (PR A):** `GET`/`PATCH /v1/tenant` solo para `owner`, con `TenantUpdated` en el outbox
- [x] **Identidad, administración (PR B):** `GET /v1/users`, `GET /v1/users/{id}` y `POST /v1/users` con contraseña temporal; bitácora con `actor_user_id`
- [x] **Identidad, administración (PR C):** `PATCH /v1/users/{id}` (baja lógica con revocación, siempre un dueño activo), `revoke-sessions`, `reset-password` y CLI `reset-password`; login y refresh ordenados contra revocaciones simultáneas
- [x] **Productos:**
  - Kysely con RLS por transacción, `/health` y `/health/ready`
  - `GET /v1/products` con paginación y búsqueda
  - Valida JWT vía JWKS remoto de Identidad (caché de 5 min; sigue funcionando si Identidad cae con las llaves en caché; falla cerrado sin ellas)
  - Tenant desde el token; costo visible solo para `owner`
- [x] Pruebas de humo en `services/*/scripts/`
- [x] CI con GitHub Actions: build, pruebas, lint, audit, imágenes y gitleaks; main protegida
- [x] @arcangel/database y @arcangel/health: conexión, transacciones por tenant y health checks compartidos
- [x] @arcangel/problem-details: errores RFC 9457 con requestId en todos los servicios
- [x] Outbox compartido en @arcangel/database (`OutboxModule`, `OutboxRepository`) junto con `isUniqueViolation`
- [x] @arcangel/http: `configureApp` y `@OptionalNotNull()`, usados por Identidad y Productos (y por las pruebas HTTP)
- [x] @arcangel/testing: base de prueba, migraciones, compuertas y espera de bloqueos para las pruebas de integración
- [x] Pruebas de integración de Identidad contra Postgres real (19: RLS, carreras de sesiones y administración de usuarios), en local y en CI, más migraciones de ida y vuelta en CI

### Siguiente
1. **Productos, resto del MVP:** marcas y líneas, alta y edición de productos, entradas de mercancía, traspasos, ajustes, importación de Excel.
2. **Ventas:** esqueleto, venta idempotente con pagos, outbox.
3. **Mensajería:** RabbitMQ, relay del outbox y consumidores idempotentes (Productos descuenta existencias, Reportes proyecta).
4. **Reportes:** esqueleto y read model ("Mi día", ventas por día, ganancia).
5. **Despliegue de la demo:** VPS con el mismo `docker compose`, HTTPS (ADR nuevo).
6. **AWS con IaC.**
7. **Fronts:** web de administración y app móvil POS.

### Deuda técnica conocida
- `auth.service.spec.ts` y `sessions.service.spec.ts` imitan funciones internas de Kysely; migrarlos a `jest.mock` de `withTenant` y `withAuthLookup`, como `password-change.service.spec.ts`.
- `sessions.service.spec.ts`: faltan los casos de token vencido, usuario inactivo y logout válido.
- `X-Powered-By: Express` visible: quitarlo en el endurecimiento.
- Un solo rol de base de datos por servicio: separar el rol de migraciones del de la aplicación (ADR futuro).
- Evaluar `@nestjs/outbox` e `@nestjs/idempotency` antes de construir el relay propio.
- Quitar `@nestjs/mau`: ningún código lo importa. Al quitarlo, eliminar también el script `deploy` (`nest deploy`) de los dos servicios. Elimina los dos avisos de severidad alta de `npm audit` (`tmp` y `undici`, solo desarrollo).
- Errores propios del gateway (429, 502, 504) en formato Problem Details
- Errores de validación estructurados ({ field, message }) y en español
- Reportes consume `TenantUpdated`, pero `docs/db/reportes.dbml` no tiene dónde guardar la zona horaria de la tienda (falta `dim_tenants`)
- Algunos smokes pasan el token como argumento de curl; usar `-H @<(...)` como `smoke-tenant.sh`
- El CLI `reset-password` imprime la contraseña temporal: en AWS no debe correr como tarea independiente (p. ej. una tarea de ECS), porque su salida iría a CloudWatch. Correrlo de forma interactiva, o que se niegue a imprimir si la salida no es una terminal (TTY).
- Productos aún no tiene pruebas de integración contra Postgres real ni migraciones de ida y vuelta en CI.

### Limitaciones aceptadas (documentadas en ADR-0002)
- El 423 de bloqueo revela que el correo existe.
- Un access token sigue válido hasta 15 min después del logout o del cambio de contraseña.
- Dos refresh simultáneos con el mismo token se interpretan como reúso: el cliente debe serializarlos.
- Si Identidad está caído y un servicio no tiene las llaves en caché, ese servicio responde 401 a todo (falla cerrado).
