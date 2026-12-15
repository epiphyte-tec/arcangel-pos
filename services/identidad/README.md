# Servicio de Identidad

Tiendas (tenants), usuarios, login, sesiones y emisión de JWT.
Contrato: [`docs/api/01-identidad.md`](../../docs/api/01-identidad.md) · Datos: [`docs/db/identidad.dbml`](../../docs/db/identidad.dbml) · Decisión: [`docs/adr/0002-identidad-propia.md`](../../docs/adr/0002-identidad-propia.md)

## Desarrollo local

Las dependencias se instalan **desde la raíz** del repo (npm workspaces, ADR-0006).

```bash
npm install                        # desde la raíz
npm run build -w @arcangel/auth    # el servicio usa el dist/ del paquete compartido
cd services/identidad
dbmate up                          # migraciones (lee .env)
npm run start:dev                  # http://localhost:3000
scripts/smoke-me.sh                # pruebas de humo (con el entorno de Docker arriba)
```

