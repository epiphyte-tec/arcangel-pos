# Arcángel POS

[English](README.md) · Español

[![CI](https://github.com/epiphyte-tec/arcangel-pos/actions/workflows/ci.yml/badge.svg)](https://github.com/epiphyte-tec/arcangel-pos/actions/workflows/ci.yml)

Sistema de inventario y punto de venta para una tienda de juguetes de colección que vende en tianguis, en línea y en expos. Backend de microservicios con un servicio de identidad propio basado en estándares, multi-tenant desde el inicio.

## El problema

La tienda llevaba unos 1,000 artículos en una libreta y una hoja de cálculo. En las expos, las ventas se anotaban a mano, los precios se negociaban al momento y el inventario se cuadraba días después. Arcángel POS lo reemplaza con un inventario real, un punto de venta móvil que funciona con mala conexión, y reportes de ventas y ganancia por día.

## Arquitectura

```mermaid
flowchart LR
    web["Web de administración (próximamente)"] --> gw
    pos["App POS móvil (próximamente)"] --> gw
    gw["API Gateway<br/>Nginx"] --> idn["Identidad"]
    gw --> prd["Productos"]
    gw -.-> ven["Ventas (próximamente)"]
    gw -.-> rep["Reportes (próximamente)"]
    prd -- "JWKS (llaves públicas)" --> idn
    idn --> dbi[("BD identidad")]
    prd --> dbp[("BD productos")]
    ven -.-> dbv[("BD ventas")]
    rep -.-> dbr[("BD reportes")]
```

- Cada servicio es dueño de su base de datos; ningún servicio lee los datos de otro.
- El gateway solo enruta, limita peticiones y agrega un ID de petición. **Cada servicio valida el JWT por su cuenta**, con las llaves públicas del servicio de identidad (JWKS), sin consultarlo en cada petición.
- Integración asíncrona con **outbox transaccional** y consumidores idempotentes (en construcción).

## Decisiones clave

Cada decisión importante está documentada como ADR (Architecture Decision Record) en [`docs/adr/`](docs/adr):

| Decisión | ADR |
|---|---|
| PostgreSQL, una base por servicio, Row-Level Security para multi-tenant | [0001](docs/adr/0001-postgresql.md) |
| Servicio de identidad propio basado en estándares (JWT RS256, JWKS, Argon2id) en lugar de un proveedor gestionado | [0002](docs/adr/0002-identidad-propia.md) |
| Node.js, TypeScript y NestJS | [0003](docs/adr/0003-node-typescript-nestjs.md) |
| SQL como fuente de verdad: Kysely y migraciones con dbmate, sin ORM | [0004](docs/adr/0004-sql-kysely-dbmate.md) |
| Nginx como API gateway | [0005](docs/adr/0005-api-gateway-nginx.md) |
| Monorepo con npm workspaces para el código compartido | [0006](docs/adr/0006-monorepo-npm-workspaces.md) |

## Seguridad

- **Aislamiento por tienda en la base de datos**: cada transacción fija el tenant con `set_config(..., true)` y Row-Level Security lo hace cumplir, además de un filtro explícito por `tenant_id` en cada consulta (defensa en profundidad). El tenant sale siempre del JWT, nunca de la petición.
- **Contraseñas**: Argon2id con parámetros de OWASP, tiempo de respuesta igualado contra la enumeración de usuarios y bloqueo tras 5 intentos fallidos (contador atómico).
- **Sesiones**: access tokens de vida corta (15 min) y **rotación de refresh tokens con detección de reúso**: un token reusado revoca toda la familia de la sesión.
- **Seguro por defecto**: un guard JWT global protege todos los endpoints; los públicos se marcan explícitamente. El verificador fija `RS256` (sin confusión de algoritmos) y valida emisor, audiencia, expiración y la forma de los claims.
- **Resiliencia**: los servicios guardan en caché las llaves públicas. Si el servicio de identidad cae, los demás siguen funcionando mientras su caché sea válida, y fallan cerrado (401) sin ella.
- **Mínimo privilegio**: los datos sensibles (costo y ganancia) solo se devuelven al rol `owner`.

## Calidad y proceso

- **CI en cada pull request** (GitHub Actions): build, pruebas unitarias, pruebas de integración contra PostgreSQL real, lint, auditoría de dependencias, build de las imágenes de Docker y escaneo de secretos (gitleaks). `main` está protegida: nada entra con un check en rojo.
- **Pruebas de integración** (servicio de identidad) con el rol de base de datos del propio servicio, sin simular la base de datos: aislamiento entre tiendas con Row-Level Security, carreras de sesiones y de administración de usuarios, y migraciones de ida y vuelta.
- Análisis estático con **CodeQL** y alertas de Dependabot.
- **Pruebas de humo** por servicio en `services/*/scripts/`.
- Pull requests pequeños, Conventional Commits y concesiones documentadas (las limitaciones conocidas están escritas, no escondidas).

## Stack

Node.js 26 · TypeScript · NestJS · PostgreSQL 17 · Kysely · dbmate · jose (JWT/JWKS) · Argon2id · Nginx · Docker Compose · Jest · oxlint · GitHub Actions

## Cómo levantarlo localmente

Requisitos: Docker, Node.js (versión en [`.nvmrc`](.nvmrc)) y [dbmate](https://github.com/amacneil/dbmate).

```bash
# 1. Configuración (valores locales; los .env nunca se versionan)
cp .env.example .env
cp services/identidad/.env.example services/identidad/.env
cp services/productos/.env.example services/productos/.env

# 2. Llave para firmar JWT (Docker secret, nunca se versiona)
mkdir -p secrets
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets/jwt-private.pem

# 3. Dependencias (desde la raíz del repo: npm workspaces)
npm install

# 4. Base de datos y migraciones
docker compose up -d postgres
(cd services/identidad && dbmate up)
(cd services/productos && dbmate up)

# 5. Todo lo demás
docker compose up -d --build
docker compose ps        # todos los servicios deben estar "healthy"

# 6. Tienda inicial y su dueño (imprime una contraseña temporal)
docker compose exec identidad node dist/cli/create-owner.js \
  --tenant-name "Demo Store" --slug demo-store \
  --email owner@example.com --name "Demo Owner"

# Solo en emergencias: el único dueño olvidó su contraseña (imprime una temporal nueva).
# Si hay otro dueño activo, restablécela desde la aplicación.
docker compose exec identidad node dist/cli/reset-password.js --email owner@example.com
```

Documentación de la API (Swagger), a través del gateway:
- Identidad: http://localhost:8080/api/identidad/docs
- Productos: http://localhost:8080/api/productos/docs

## Estado

**Funciona hoy:** servicio de identidad (login, rotación de refresh tokens, logout, cuenta propia y cambio de contraseña, administración de la tienda con autorización por rol, administración completa de usuarios), paquete compartido de JWT, listado del catálogo de productos con campos según el rol, errores RFC 9457, gateway y CI.

**Sigue:** el resto del MVP de productos (movimientos de inventario, traspasos, importación de Excel), ventas, mensajería, reportes, despliegue, AWS con infraestructura como código, y los clientes web y móvil.

## Autor

**David Flores Mendoza** · [LinkedIn](https://www.linkedin.com/in/david-flores-mendoza)

Líder de ingeniería con 20 años en banca y telecomunicaciones. Construyo este proyecto de punta a punta (arquitectura, código, infraestructura y entrega) como un producto real para una tienda real. Desarrollado con asistencia de IA bajo mi dirección y revisión; el razonamiento detrás de cada decisión está en los ADRs.
