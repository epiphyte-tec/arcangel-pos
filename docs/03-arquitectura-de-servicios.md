# Arquitectura interna de un servicio

Cómo se organiza el código **dentro** de cada servicio NestJS y qué viene de los paquetes compartidos. Aplica igual a Identidad, Productos, Ventas y Reportes.

## Las capas

```
Petición HTTP
     │
     ▼
 Guards globales (@arcangel/auth)    JWT válido (salvo @Public) → request.user; @Roles(...) → 403
     ▼
┌──────────────┐  Qué entra y qué sale por HTTP: rutas, validación de la entrada (DTOs),
│  Controller  │  códigos de respuesta, roles requeridos, allow-list de la respuesta.
└──────┬───────┘  NO tiene reglas de negocio ni SQL. Traduce errores de dominio a HTTP.
       ▼
┌──────────────┐  Los casos de uso: "registrar un traspaso", "dar de alta un usuario".
│   Service    │  Aquí viven las reglas de negocio y se abren las transacciones (withTenant).
└──────┬───────┘  No sabe de HTTP ni escribe SQL directamente. Lanza errores de dominio.
       ▼
┌──────────────┐  Acceso a datos: las consultas SQL con Kysely. Una función por consulta.
│  Repository  │  No abre transacciones ni decide reglas: recibe `trx`, solo lee y escribe.
└──────┬───────┘
       ▼
   PostgreSQL (RLS por tenant)

 Cualquier excepción sin manejar → filtro global (@arcangel/problem-details) → RFC 9457 + requestId
```

**La regla de dependencia:** cada capa solo conoce a la de abajo. El controller llama al service; el service llama al repository. Nunca al revés, y el controller nunca salta directo al repository.

**¿Y MVC?** Es la misma idea de separar responsabilidades. En una API no hay *View*: la "vista" es el JSON que devuelve el controller. El *Model* de MVC aquí se reparte entre el service (reglas) y el repository (datos).

### Por qué separar así

- **Cada cosa tiene un solo lugar.** ¿Un bug en una regla de negocio? Está en el service. ¿Una consulta lenta? En el repository.
- **Se prueba por partes.** El service se prueba con un repository falso, sin base de datos (`jest.mock('@arcangel/database')` para `withTenant`); el repository, contra una base real.
- **Se puede cambiar una capa sin tocar las otras.**

## Código compartido (`packages/`, ADR-0006)

| Paquete | Qué da | Cómo se usa en un servicio |
|---|---|---|
| `@arcangel/auth` | Verificador JWT (RS256, `iss`, `aud`, `exp`, forma de claims), guard global, `@Public()`, `@CurrentUser()`, `@Roles()` (con `RolesGuard` global, 403), `AuthenticatedUser` (`userId`, `tenantId`, `role`, `sessionId`), `InvalidAccessTokenError` | `JwtAuthModule.forRootAsync({ inject, useFactory: () => ({ issuer, audience, getKeySet }) })`. `getKeySet` es perezosa: JWKS local en Identidad, `createRemoteJWKSet` en los demás |
| `@arcangel/database` | `DatabaseModule` (global), token `DATABASE`, `withTenant<DB, T>(db, tenantId, work)`; `OutboxModule` y `OutboxRepository` (`insertEvent(trx, { tenantId, eventType, payload })`, en la transacción del cambio); `isUniqueViolation(error)` para traducir el error del INSERT (el type guard expone `constraint` para saber qué restricción chocó) | `DatabaseModule.forRootAsync({ inject: [ConfigService], useFactory: c => ({ connectionString: c.getOrThrow('DATABASE_URL'), poolMax: 10 }) })`. Cada servicio define `export type Database = Kysely<DB>` con su `db.types.ts`. `OutboxModule` en el módulo que escribe eventos; su base necesita la tabla `outbox` |
| `@arcangel/health` | `GET /health` (liveness, sin base) y `GET /health/ready` (readiness, `select 1`, 503 si falla), públicos | `HealthModule` en `AppModule` |
| `@arcangel/http` | `configureApp(app)`: `ValidationPipe` (`transform`, `whitelist`, `forbidNonWhitelisted`), versionado por URI y `trust proxy` (`loopback, uniquelocal`); `@OptionalNotNull()` para los campos opcionales de un PATCH | `NestFactory.create<NestExpressApplication>(AppModule)` y `configureApp(app)` en `main.ts`; las pruebas HTTP llaman a la misma función |
| `@arcangel/problem-details` | Filtro global RFC 9457 con `requestId`, `ProblemException` para errores del dominio | `ProblemDetailsModule.forRootAsync(...)` con `typeBaseUrl`; `new ProblemException({ status, type, title, detail, extensions })` |
| `@arcangel/testing` | Solo pruebas de integración: `createTestDatabase<DB>(url, max)`, `migrateTestDatabase(url, serviceRoot)`, `createGate()` y `waitForBlockedQuery(db)` | Siempre en `devDependencies`; lo importan solo `test/integration/` y su `globalSetup`, nunca `src/` |

## Organización por funcionalidad, no por capa

```
src/
├── main.ts                    arranque: configureApp (de @arcangel/http), enableShutdownHooks, Swagger, puerto
├── app.module.ts              módulo raíz: Config, DatabaseModule, JwtAuthModule, HealthModule,
│                              ProblemDetailsModule y los módulos de funcionalidad
├── database/
│   ├── database.ts              export type Database = Kysely<DB>
│   └── db.types.ts              tipos de las tablas, GENERADOS con kysely-codegen (no se editan)
└── products/
    ├── products.module.ts       declara controller, service y repository
    ├── products.controller.ts   HTTP
    ├── products.service.ts      casos de uso
    ├── products.repository.ts   SQL
    ├── products.errors.ts       errores de dominio
    └── dto/                     forma de lo que entra y sale (Data Transfer Objects)
test/integration/              *.int-spec.ts contra Postgres real, con el rol del servicio (RLS, bloqueos, atomicidad)
scripts/                       pruebas de humo (smoke-*.sh): solo imprimen códigos HTTP
db/migrations/                 dbmate (SQL); db/seeds/ datos de desarrollo
```

Todo lo de una funcionalidad está junto. La alternativa (una carpeta `controllers/`, otra `services/`, otra `repositories/`) obliga a saltar entre carpetas para entender una sola funcionalidad.

## El módulo: cómo se conectan las piezas

```ts
@Module({
  controllers: [ProductsController],
  providers: [ProductsService, ProductsRepository],
})
export class ProductsModule {}
```

NestJS arma el grafo e **inyecta** las dependencias (como Spring). Un módulo solo puede inyectar sus propios providers y lo que **exportan** los módulos que importa (o los módulos globales). El error `Nest can't resolve dependencies of X (?)` casi siempre es un provider que falta en `providers` o en `exports`; lo detecta `app.module.spec.ts`, que compila el `AppModule` sin base ni red.

## DTOs

Un DTO define la forma exacta de lo que entra o sale por la API: valida la entrada (class-validator), documenta Swagger y evita **exponer la tabla tal cual**. La respuesta se arma con una **allow-list explícita** en el controller.

## Patrones obligatorios (detalle en `CLAUDE.md`)

- Transacciones cortas con `withTenant`; nada lento dentro (Argon2, HTTP, firmas).
- Los errores que deben dejar rastro se lanzan **después** del commit (el callback regresa una señal; el `throw` va afuera).
- "Usar una sola vez" y contadores: un `UPDATE` condicional atómico, nunca leer y luego escribir.
- Un `UPDATE` que debía afectar una fila y afecta 0 se lanza como error (RLS pudo ocultar la fila).
- Además de RLS, filtro explícito por `tenant_id`.

## Dónde va cada regla del proyecto

| Regla | Capa |
|---|---|
| Validar que `quantity` sea un entero positivo | DTO (validación de entrada) |
| Solo `owner` puede administrar usuarios | Controller (`@Roles('owner')`) |
| Ocultar `cost` si el rol no es `owner` (`role === 'owner'`) | Controller (allow-list de la respuesta) |
| "Un traspaso genera salida y entrada con el mismo `group_id`" | Service |
| "Siempre debe existir un `owner` activo" | Service, con verificación atómica en la transacción |
| Abrir la transacción y fijar `app.tenant_id` | Service, con `withTenant` de `@arcangel/database` |
| Escribir el evento en el outbox en la misma transacción | Service (llama al repository del outbox) |
| `SELECT` de productos con sus existencias | Repository |
| Convertir un error de dominio en 409/422 | Controller (`ProblemException`) |
