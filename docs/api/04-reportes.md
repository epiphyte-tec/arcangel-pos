# API · Reportes

Base: `/api/reportes`. **Solo lectura**: nadie escribe aquí por API; se llena con eventos. Los datos pueden ir unos segundos atrás (D3).

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/v1/daily-summary` | todos | `?salesChannelId=&date=`: totales del día, desglose por método de pago (W6, M6) |
| GET | `/v1/sale-lines` | owner | `?salesChannelId=&date=`: renglones vendidos (reporte 1) |
| GET | `/v1/sales-channels/{id}/summary` | owner | "¿Cómo me fue en esta expo?": totales de todo el periodo del lugar de venta |

```json
// GET /v1/daily-summary?salesChannelId=…&date=2026-12-06   (rol owner)
{
  "salesChannelId": "…",
  "businessDate": "2026-12-06",
  "salesCount": 14,
  "itemsSold": 23,
  "listTotal": "13500.00",
  "total": "12350.00",
  "discountTotal": "1150.00",
  "grossProfit": "4180.00",
  "linesWithoutCost": 3,
  "returnsTotal": "0.00",
  "payments": [
    { "method": "Efectivo",      "count": 8, "amount": "6200.00" },
    { "method": "Transferencia", "count": 4, "amount": "3650.00" },
    { "method": "Terminal",      "count": 3, "amount": "2500.00" }
  ],
  "asOf": "2026-12-06T02:10:00Z"
}
```

- Para `seller`: sin `grossProfit` ni `linesWithoutCost`.
- `asOf`: hasta cuándo está actualizado el modelo de lectura, para que el front pueda mostrarlo.
- `date` es la fecha de negocio en la zona horaria de la tienda.

## Eventos consumidos
`SaleRegistered`, `SaleReturned`, `SalesChannelCreated`, `SalesChannelUpdated`, `ProductCreated`, `ProductUpdated`, `UserCreated`, `UserUpdated`, `TenantUpdated`.

## Fuera del MVP
Reconstrucción del modelo de lectura por API, comparación entre expos, productos más vendidos.
