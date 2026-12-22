# Arcángel POS

English · [Español](README.es.md)

[![CI](https://github.com/epiphyte-tec/arcangel-pos/actions/workflows/ci.yml/badge.svg)](https://github.com/epiphyte-tec/arcangel-pos/actions/workflows/ci.yml)

Inventory and point-of-sale system for a collectible toy store that sells at street markets, online and at conventions. Microservices backend with its own standards-based identity service, multi-tenant from day one.

## The problem

The store tracked about 1,000 items in a notebook and a spreadsheet. At conventions, sales were written down by hand, prices were negotiated on the spot, and stock was reconciled days later. Arcángel POS replaces that with a real inventory, a mobile POS that works with poor connectivity, and daily sales and profit reports.

## Architecture

```mermaid
flowchart LR
    web["Admin web (planned)"] --> gw
    pos["Mobile POS (planned)"] --> gw
    gw["API Gateway<br/>Nginx"] --> idn["Identity"]
    gw --> prd["Products"]
    gw -.-> sal["Sales (planned)"]
    gw -.-> rep["Reports (planned)"]
    prd -- "JWKS (public keys)" --> idn
    idn --> dbi[("identity DB")]
    prd --> dbp[("products DB")]
    sal -.-> dbs[("sales DB")]
    rep -.-> dbr[("reports DB")]
```

- Each service owns its database; services never read each other's data.
- The gateway only routes, rate-limits and adds a request ID. **Each service validates the JWT itself**, with the identity service's public keys (JWKS), without calling it on every request.
- Asynchronous integration through a **transactional outbox** and idempotent consumers (in progress).

## Key decisions

Every significant decision is recorded as an Architecture Decision Record in [`docs/adr/`](docs/adr):

| Decision | ADR |
|---|---|
| PostgreSQL, one database per service, Row-Level Security for multi-tenancy | [0001](docs/adr/0001-postgresql.md) |
| Own identity service, built on standards (JWT RS256, JWKS, Argon2id) instead of a managed provider | [0002](docs/adr/0002-identidad-propia.md) |
| Node.js, TypeScript and NestJS | [0003](docs/adr/0003-node-typescript-nestjs.md) |
| SQL as the source of truth: Kysely query builder and dbmate migrations, no ORM | [0004](docs/adr/0004-sql-kysely-dbmate.md) |
| Nginx as API gateway | [0005](docs/adr/0005-api-gateway-nginx.md) |
| Monorepo with npm workspaces for shared code | [0006](docs/adr/0006-monorepo-npm-workspaces.md) |

## Security highlights

- **Tenant isolation in the database**: every transaction sets the tenant with `set_config(..., true)` and Row-Level Security enforces it, plus an explicit `tenant_id` filter in every query (defense in depth). The tenant always comes from the JWT, never from the request.
- **Passwords**: Argon2id with OWASP parameters, response-time equalization against user enumeration, and account lockout after 5 failed attempts (atomic counter).
- **Sessions**: short-lived access tokens (15 min) and refresh token **rotation with reuse detection**: a reused token revokes the whole session family.
- **Secure by default**: a global JWT guard protects every endpoint; public ones must be explicitly marked. The verifier pins `RS256` (no algorithm confusion) and validates issuer, audience, expiry and claim shape.
- **Resilience**: services cache the public keys. If the identity service goes down, the others keep working while their cache is valid, and fail closed (401) without it.
- **Least privilege**: role-based data (cost and profit) is returned only to the `owner` role.

## Quality and process

- **CI on every pull request** (GitHub Actions): build, unit tests, integration tests against a real PostgreSQL, lint, dependency audit, Docker image builds and secret scanning (gitleaks). `main` is protected: nothing merges with a red check.
- **Integration tests** (identity service) run as the service's own database role, without mocking the database: tenant isolation with Row-Level Security, session and user-administration race conditions, and migrations applied, rolled back and re-applied.
- **CodeQL** static analysis and Dependabot alerts.
- **Smoke tests** per service in `services/*/scripts/`.
- Small pull requests, Conventional Commits, and documented trade-offs (known limitations are written down, not hidden).

## Tech stack

Node.js 26 · TypeScript · NestJS · PostgreSQL 17 · Kysely · dbmate · jose (JWT/JWKS) · Argon2id · Nginx · Docker Compose · Jest · oxlint · GitHub Actions

## Running locally

Requirements: Docker, Node.js (version in [`.nvmrc`](.nvmrc)) and [dbmate](https://github.com/amacneil/dbmate).

```bash
# 1. Configuration (local values; .env files are never committed)
cp .env.example .env
cp services/identidad/.env.example services/identidad/.env
cp services/productos/.env.example services/productos/.env

# 2. JWT signing key (Docker secret, never committed)
mkdir -p secrets
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out secrets/jwt-private.pem

# 3. Dependencies (from the repo root: npm workspaces)
npm install

# 4. Database and migrations
docker compose up -d postgres
(cd services/identidad && dbmate up)
(cd services/productos && dbmate up)

# 5. Everything else
docker compose up -d --build
docker compose ps        # all services should be "healthy"

# 6. Initial store and owner (prints a temporary password once)
docker compose exec identidad node dist/cli/create-owner.js \
  --tenant-name "Demo Store" --slug demo-store \
  --email owner@example.com --name "Demo Owner"

# Emergency only: the sole owner forgot their password (prints a new temporary one once).
# If there is another active owner, reset it from the app instead.
docker compose exec identidad node dist/cli/reset-password.js --email owner@example.com
```

API documentation (Swagger), through the gateway:
- Identity: http://localhost:8080/api/identidad/docs
- Products: http://localhost:8080/api/productos/docs

## Status

**Working today:** identity service (login, refresh rotation, logout, account and password management, store administration with role-based authorization, full user administration), shared JWT package, products catalog listing with role-based fields, RFC 9457 errors, gateway, CI.

**Next:** the rest of the products MVP (stock movements, transfers, Excel import), sales, messaging, reports, deployment, AWS with infrastructure as code, and the web and mobile clients.

## Author

**David Flores Mendoza** · [LinkedIn](https://www.linkedin.com/in/david-flores-mendoza)

Engineering leader with 20 years in banking and telecom. I build this project end to end (architecture, code, infrastructure and delivery) as a real product for a real store. Developed with AI assistance under my direction and review; the reasoning behind each decision is in the ADRs.
