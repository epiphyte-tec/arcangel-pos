# API · Productos

Base: `/api/productos`.

## Catálogo

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/v1/brands` | todos | Marcas |
| POST | `/v1/brands` | owner | Crear marca |
| GET | `/v1/brands/{id}/product-lines` | todos | Líneas de una marca |
| POST | `/v1/brands/{id}/product-lines` | owner | Crear línea |
| GET | `/v1/products` | todos | Lista "tipo Excel" (W1): filtros `search`, `brandId`, `productLineId`, `active`; incluye existencia por ubicación |
| GET | `/v1/products/{id}` | todos | Detalle (W2): datos, códigos, existencias por ubicación |
| POST | `/v1/products` | owner | Crear producto |
| PATCH | `/v1/products/{id}` | owner | Editar; requiere `version` (409 si cambió) |
| POST | `/v1/products/{id}/deactivate` · `/activate` | owner | Baja / alta lógica |
| POST | `/v1/products/{id}/barcodes` | owner | Agregar código de barras |
| DELETE | `/v1/products/{id}/barcodes/{code}` | owner | Quitar código (no tiene historia) |
| POST | `/v1/products/{id}/image-upload-url` | owner | URL firmada para subir la imagen directo al almacenamiento |
| GET | `/v1/products/{id}/movements` | owner | Movimientos recientes (W2) |

**`cost` solo aparece en respuestas para `owner`.** Para `seller` el campo no existe en el JSON.

Imagen: el front pide una **URL firmada** (*presigned URL*), sube el archivo directo al almacenamiento S3-compatible y luego guarda la llave con `PATCH`. El archivo nunca pasa por el servicio.

## Búsqueda del POS (decisión D2)

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/v1/products/lookup` | todos | `?q=` texto o `?barcode=`, más `locationId` obligatorio |

```json
// GET /v1/products/lookup?barcode=630509123456&locationId=…
{
  "items": [
    { "id": "…", "sku": "HAS-ML-001",    "name": "Spider-Man",               "listPrice": "800.00", "stockAtLocation": 0 },
    { "id": "…", "sku": "HAS-ML-001-CD", "name": "Spider-Man (caja dañada)", "listPrice": "600.00", "stockAtLocation": 1 }
  ]
}
```

Más de un resultado por código de barras → el POS pregunta cuál.

## Existencias

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/v1/locations` | todos | Ubicaciones |
| POST | `/v1/locations` | owner | Crear ubicación; `id` del cliente (decisión D1) |
| PATCH | `/v1/locations/{id}` | owner | Renombrar, activar/desactivar |
| GET | `/v1/locations/{id}/stock-summary` | todos | Llevé / vendí / queda por artículo (W4, reporte 3) |
| POST | `/v1/receipts` | owner | Entrada de mercancía de productos que **ya existen** (resurtido) |
| POST | `/v1/transfers` | owner | Traspaso entre ubicaciones |
| POST | `/v1/adjustments` | owner | Ajuste con motivo obligatorio |

```json
// POST /v1/transfers
{
  "id": "c3a1…",                       // del cliente
  "fromLocationId": "…bodega",
  "toLocationId": "…expo",
  "lines": [ { "productId": "…", "quantity": 2 }, { "productId": "…", "quantity": 8 } ]
}
```

Un traspaso genera, en una transacción, una salida y una entrada por línea con el mismo `group_id`.

### Crear un producto vs. registrar una entrada

Son dos cosas distintas:

| Acción | Endpoint | Qué cambia |
|---|---|---|
| Definir un artículo nuevo | `POST /v1/products` | El catálogo. **No** cambia existencias. |
| Llegaron piezas físicas | `POST /v1/receipts` | Existencias: un movimiento `receipt` (+N) en una ubicación. |
| Carga o cambios masivos | Importación de Excel | Ambas cosas, en lote. |

Ejemplo: tu amigo compra 6 Spider-Man más. El artículo ya existe, así que solo se registra la entrada. Si compra una figura que nunca había tenido, primero se crea el producto y luego se registra la entrada.

```json
// POST /v1/receipts
{
  "id": "e71b…",                       // del cliente
  "locationId": "…bodega",
  "reason": "Compra a proveedor",
  "lines": [ { "productId": "…", "quantity": 6 } ]
}
```

## Excel

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| POST | `/v1/exports` | owner | Genera el Excel y guarda la foto base → descarga `.xlsx` |
| POST | `/v1/imports` | owner | Sube archivo (`multipart`) + `mode` → `202 Accepted` con `importId` |
| GET | `/v1/imports/{id}` | owner | Estado y resumen (nuevos, cambios, ajustes, conflictos, errores) |
| GET | `/v1/imports/{id}/rows` | owner | Renglones, filtrables por `action` |
| PATCH | `/v1/imports/{id}/rows/{rowId}` | owner | Resolver un conflicto: `{ "resolution": "keep_system" \| "use_file" }` |
| POST | `/v1/imports/{id}/apply` | owner | Aplica todo en una transacción; `409` si quedan conflictos |
| POST | `/v1/imports/{id}/cancel` | owner | Descarta una importación **aún no aplicada** (`validating` o `pending_confirmation`); `409` si ya se aplicó |

Una importación **aplicada no se cancela**: ya generó movimientos, que nunca se borran. Para corregirla se usan ajustes o una nueva importación.

`202 Accepted`: validar 1,000 renglones puede tardar; el front consulta `GET /v1/imports/{id}` hasta que el estado sea `pending_confirmation`.

## Eventos
- **Consume:** `SaleRegistered`, `SaleReturned` (de Ventas).
- **Publica:** `ProductCreated`, `ProductUpdated`, `StockMoved`.
