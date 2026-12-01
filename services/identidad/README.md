# Servicio de Identidad

Tiendas (tenants), usuarios, login, sesiones y emisión de JWT.
Contrato: [`docs/api/01-identidad.md`](../../docs/api/01-identidad.md) · Datos: [`docs/db/identidad.dbml`](../../docs/db/identidad.dbml) · Decisión: [`docs/adr/0002-identidad-propia.md`](../../docs/adr/0002-identidad-propia.md)

## Desarrollo local

```bash
npm install
dbmate up          # migraciones (lee .env)
npm run start:dev  # http://localhost:3000
```

