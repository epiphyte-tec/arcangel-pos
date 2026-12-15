# Servicio de Productos

Catálogo, existencias, movimientos e importación de Excel.
Contrato: [`docs/api/02-productos.md`](../../docs/api/02-productos.md) · Datos: [`docs/db/productos.dbml`](../../docs/db/productos.dbml)

## Desarrollo local

Las dependencias se instalan **desde la raíz** del repo (npm workspaces, ADR-0006).

```bash
npm install                        # desde la raíz
npm run build -w @arcangel/auth    # el servicio usa el dist/ del paquete compartido
cd services/productos
dbmate up                          # migraciones (lee .env)
npm run start:dev                  # http://localhost:3000
scripts/smoke-me.sh                # pruebas de humo (con el entorno de Docker arriba)
scripts/smoke-products.sh          # pruebas de humo (con el entorno de Docker arriba)
```

