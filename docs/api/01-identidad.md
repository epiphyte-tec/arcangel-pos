# API · Identidad

Base: `/api/identidad`. Ver ADR-0002.

## Autenticación (sin token)

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/v1/auth/login` | Correo + contraseña → tokens |
| POST | `/v1/auth/refresh` | Refresh token → nuevo par (rotación) |
| POST | `/v1/auth/logout` | Revoca el refresh token → `204` |
| GET | `/.well-known/jwks.json` | Llaves públicas para validar JWT (la usan los otros servicios) |

`POST /v1/auth/login`

```json
// request
{ "email": "david@prueba.com", "password": "••••••••", "deviceName": "Android - Moto G" }

// 200
{
  "accessToken": "eyJ...",
  "expiresIn": 900,
  "refreshToken": "q8Zk...",
  "user": { "id": "…", "displayName": "David", "role": "owner", "tenantId": "…" }
}
```

- Correo inexistente o contraseña incorrecta: **el mismo** `401` con el mismo mensaje.
- Cuenta bloqueada por intentos: `423 Locked` con hasta cuándo.
- Refresh con un token ya usado: se revoca toda la familia y responde `401` (reúso detectado).

## Cuenta propia (cualquier rol)

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/v1/me` | Usuario y tienda actuales |
| POST | `/v1/me/password` | Cambiar contraseña (pide la actual); revoca las demás sesiones |

## Administración (solo `owner`)

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/v1/tenant` | Datos de la tienda (nombre, zona horaria, moneda) |
| PATCH | `/v1/tenant` | Editar datos de la tienda |
| GET | `/v1/users` | Usuarios de la tienda |
| POST | `/v1/users` | Crear usuario (correo, nombre, rol, contraseña inicial) |
| PATCH | `/v1/users/{id}` | Cambiar nombre, rol o estado (`disabled` revoca sus sesiones) |
| POST | `/v1/users/{id}/revoke-sessions` | Cerrar todas sus sesiones (p. ej. un ayudante perdió el celular) |

## Eventos publicados
`UserCreated`, `UserUpdated`, `TenantUpdated` (los consume Reportes). Nunca incluyen hash ni tokens.

## Fuera del MVP
Alta de tiendas nuevas (la tienda inicial se crea con un script), recuperación de contraseña por correo, MFA.
