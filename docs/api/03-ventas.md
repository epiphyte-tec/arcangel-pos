# API · Ventas

Base: `/api/ventas`.

## Configuración

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/v1/sales-channels` | todos | Lugares de venta; `?availableOn=2026-12-06` devuelve solo los activos ese día (M2) |
| POST | `/v1/sales-channels` | owner | Crear; `id` del cliente; expo con fechas y `defaultLocationId` (D1) |
| PATCH | `/v1/sales-channels/{id}` | owner | Editar, activar/desactivar |
| GET | `/v1/payment-methods` | todos | Métodos de pago activos |
| POST | `/v1/payment-methods` | owner | Crear método |
| PATCH | `/v1/payment-methods/{id}` | owner | Editar, activar/desactivar |

## Ventas

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| POST | `/v1/sales` | todos | Registrar venta (POS) |
| GET | `/v1/sales` | todos | `?salesChannelId=&date=&sellerId=`; un `seller` solo ve las suyas |
| GET | `/v1/sales/{id}` | todos | Detalle con líneas y pagos |
| POST | `/v1/sales/{id}/returns` | owner | Devolución (única forma de corregir una venta) |

```json
// POST /v1/sales
{
  "id": "a13f…",                              // generado en el celular
  "salesChannelId": "…expo-diciembre",
  "occurredAt": "2026-12-06T00:42:10Z",       // reloj del celular
  "lines": [
    { "productId": "…", "quantity": 1, "listPrice": "950.00", "unitPrice": "850.00" },
    { "productId": "…", "quantity": 2, "listPrice": "120.00", "unitPrice": "120.00" }
  ],
  "payments": [
    { "paymentMethodId": "…efectivo", "amount": "590.00" },
    { "paymentMethodId": "…transferencia", "amount": "500.00", "reference": "MBAN 0098812" }
  ],
  "notes": null
}
```

El servidor:
1. Toma `sellerId` del token y `locationId` del lugar de venta. **Nunca del body.**
2. Pide a Productos nombre, SKU y **costo** de cada producto para la foto de la línea (D4).
3. Calcula `lineTotal`, `listTotal` y `total`; valida que los pagos sumen exactamente el total (`422` si no) y que los métodos que lo exigen traigan `reference`.
4. Guarda venta, líneas, pagos y el evento `SaleRegistered` en el outbox, en una transacción.

`listPrice` viaja desde el cliente porque es el precio que el vendedor **vio** al cobrar; si cambió en Productos mientras tanto, la venta conserva lo que se mostró.

Sin existencia suficiente **no se rechaza** la venta (regla del dominio).

## Eventos
- **Publica:** `SaleRegistered`, `SaleReturned`, `SalesChannelCreated`, `SalesChannelUpdated`.
- **Consume:** ninguno en el MVP.
