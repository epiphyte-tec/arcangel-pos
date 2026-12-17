# API · Convenciones y gateway

> Contrato de diseño v0.1. Cada servicio lo implementa en NestJS y publica su Swagger/OpenAPI generado desde el código; este documento es lo que ese código debe cumplir.
> Pantallas de referencia: `docs/wireframes/`.

## 1. Gateway

Una sola puerta de entrada. Los fronts solo conocen una URL.

| Ruta pública | Servicio |
|---|---|
| `/api/identidad/*` | identidad |
| `/api/productos/*` | productos |
| `/api/ventas/*` | ventas |
| `/api/reportes/*` | reportes |

Responsabilidades del gateway (y nada más: **sin lógica de negocio**):

- Enrutar por prefijo y quitarlo (`/api/productos/v1/products` → `productos:/v1/products`).
- CORS para los fronts.
- Límite de peticiones (*rate limiting*), estricto en `POST /api/identidad/v1/auth/login`.
- Generar `X-Request-Id` si no viene, y pasarlo a los servicios para rastrear una petición en todos los logs.

La validación del JWT la hace **cada servicio** (ADR-0002). El gateway puede rechazar antes peticiones sin token, pero los servicios nunca confían en que ya se validó (defensa en profundidad).

Tecnología del gateway: pendiente, **ADR-0005**.

## 2. Reglas comunes a todos los servicios

### Rutas
- Versionadas: `/v1/...`. Un cambio incompatible crea `/v2`; nunca se rompe `/v1` en uso.
- Recursos en inglés, plural, kebab-case: `/v1/sales-channels`, `/v1/products/{id}/barcodes`.
- Acciones que no son CRUD: verbo como sub-recurso con `POST` (`/v1/imports/{id}/apply`).
- Nunca `DELETE` sobre datos con historia: se usan `.../deactivate`.

### Autenticación y tenant
- Header `Authorization: Bearer <accessToken>` en todo excepto login, refresh y JWKS.
- **El `tenant_id` sale SIEMPRE del token**, nunca del body, la URL ni un header. Un cliente no puede pedir datos de otra tienda.
- Cada servicio abre su transacción con `set_config('app.tenant_id', <del token>, true)`.
- Roles: `owner` (Dueño) y `seller` (Vendedor). Cada endpoint indica cuál requiere.

### JSON
- Campos en `camelCase`.
- **Dinero como texto decimal**: `"800.00"`, nunca número. JSON solo tiene flotantes y `0.1 + 0.2 ≠ 0.3`.
- Fechas y horas: ISO 8601 en UTC (`"2026-12-06T00:42:10Z"`). Fecha de negocio: `"2026-12-05"`.
- IDs: UUID.

### IDs generados por el cliente e idempotencia
Ventas, devoluciones, movimientos (traspasos, ajustes, entradas) y lugares de venta llevan `id` generado por el cliente.

- Primera vez: `201 Created`.
- Mismo `id` con el mismo contenido (un reintento): `200 OK` con el recurso existente. **No se duplica.**
- Mismo `id` con contenido distinto: `409 Conflict`.

Así el POS puede reintentar sin miedo cuando la señal falla.

### Concurrencia en ediciones
Los recursos editables (productos) llevan `version`. El `PATCH` la envía; si alguien guardó antes, responde `409 Conflict` y el front pide recargar (*bloqueo optimista*).

### Paginación
`?limit=50&offset=0` (máx. 200). Respuesta: `{ "items": [...], "total": 948, "limit": 50, "offset": 0 }`.

### Errores: RFC 9457 (Problem Details)
`Content-Type: application/problem+json`

```json
{
  "type": "Los errores genéricos usan about:blank. Los del dominio apuntan a su sección en docs/api/errores.md",
  "title": "Los pagos no suman el total de la venta",
  "status": 422,
  "detail": "Pagos: 1000.00, total: 1090.00",
  "requestId": "7f1c..."
}
```

| Código | Cuándo |
|---|---|
| 400 | Formato inválido (falta un campo, UUID mal formado) |
| 401 | Sin token o token inválido/expirado |
| 403 | Token válido, rol insuficiente |
| 404 | No existe (o es de otra tienda: mismo 404, no se revela) |
| 409 | Conflicto: versión vieja, `id` repetido con otro contenido, conflictos sin resolver |
| 422 | Formato correcto pero viola una regla de negocio |
| 429 | Demasiadas peticiones |

### Operación
- `GET /health` sin auth en cada servicio (lo usa el healthcheck de Docker).
- Swagger en `/docs` de cada servicio.

## 3. Decisiones tomadas a partir de los wireframes

| # | Decisión | Por qué |
|---|---|---|
| D1 | **Crear una expo: el front llama a los dos servicios.** Primero `POST productos/v1/locations` (tipo `event`), luego `POST ventas/v1/sales-channels` con esa ubicación. | Simple para el MVP. Ambos con `id` del cliente: si el segundo falla, se reintenta sin duplicar. Una ubicación huérfana es inofensiva. |
| D2 | **La búsqueda del POS es un solo endpoint de Productos** que regresa artículo + existencia en la ubicación indicada. | Una llamada desde el celular, no dos. Todo vive en Productos. |
| D3 | **"Mi día" sale de Reportes**, aceptando unos segundos de retraso. | Normalmente se consulta al cierre. Confirmado por el usuario. |
| D4 | **El costo nunca lo manda el cliente.** Ventas lo obtiene de Productos al registrar la venta. | Los vendedores no ven costos; un cliente no puede alterar la ganancia. |
