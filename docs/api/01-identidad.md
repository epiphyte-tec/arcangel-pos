# API · Identidad

Base: `/api/identidad`. Ver ADR-0002. Errores en formato RFC 9457 (`docs/api/00-convenciones.md`, catálogo en `docs/api/errores.md`).

## Autenticación (sin token)

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/v1/auth/login` | Correo + contraseña → tokens |
| POST | `/v1/auth/refresh` | Refresh token → nuevo par (rotación) |
| POST | `/v1/auth/logout` | Revoca la familia del refresh token → `204` (idempotente) |
| GET | `/.well-known/jwks.json` | Llaves públicas para validar JWT (la usan los otros servicios) |

`POST /v1/auth/login`

```json
// request
{ "email": "dueno@ejemplo.com", "password": "••••••••", "deviceName": "Android - Moto G" }

// 200
{
  "accessToken": "eyJ...",
  "expiresIn": 900,
  "refreshToken": "q8Zk...",
  "user": { "id": "…", "displayName": "Dueño", "role": "owner", "tenantId": "…" }
}
```

- Correo inexistente, contraseña incorrecta, usuario o tienda inactivos: **el mismo** `401`.
- Cuenta bloqueada por intentos: `423`, `type` `account-locked`, extensión `lockedUntil`.
- Refresh con un token ya usado: se revoca toda la familia y responde `401` (reúso detectado).

## Cuenta propia (cualquier rol)

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/v1/me` | Usuario y tienda actuales (leídos de la base) |
| POST | `/v1/me/password` | Cambiar contraseña (pide la actual); revoca las demás sesiones y conserva la actual (`sid`) → `204` |

## Administración (solo `owner`)

Todos exigen el rol `owner` con `@Roles('owner')`: un `seller` recibe **`403`**. Un usuario de otra tienda responde **`404`** (no se revela que existe).

### Tienda

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/v1/tenant` | Datos de la tienda: `id`, `name`, `slug`, `timezone`, `currency` |
| PATCH | `/v1/tenant` | Editar `name` y `timezone` (IANA). Emite `TenantUpdated` |

`currency` no es editable: cambiarla no convierte los importes ya guardados (`"800.00"` pasaría de pesos a otra moneda sin que nadie lo note). `slug` y `status` tampoco son editables. Enviar un campo no editable, `null`, un offset como `"-06:00"` en lugar de un nombre IANA, o ningún campo responde `400`.

### Usuarios

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/v1/users` | Usuarios de la tienda, paginado (`limit`, `offset`, filtro opcional `status`) |
| GET | `/v1/users/{id}` | Un usuario |
| POST | `/v1/users` | Alta: `email`, `displayName`, `role`. Responde `201` con el usuario y una **contraseña temporal** |
| PATCH | `/v1/users/{id}` | Cambiar `displayName`, `role` o `status` |
| POST | `/v1/users/{id}/revoke-sessions` | Cerrar todas sus sesiones (p. ej. perdió el celular) → `204` |
| POST | `/v1/users/{id}/reset-password` | Nueva contraseña temporal para un empleado que olvidó la suya → `200` |

Usuario en las respuestas: `{ id, email, displayName, role, status, lastLoginAt, createdAt }`. Nunca el hash ni contadores internos.

**Alta (`POST /v1/users`)**

```json
// request
{ "email": "ayudante@ejemplo.com", "displayName": "Ayudante", "role": "seller" }

// 201
{
  "user": { "id": "…", "email": "ayudante@ejemplo.com", "displayName": "Ayudante", "role": "seller", "status": "active", "lastLoginAt": null, "createdAt": "…" },
  "temporaryPassword": "x7Kp…"
}
```

- La contraseña temporal la **genera el sistema** (aleatoria, `randomBytes`), se guarda solo su hash Argon2id y **aparece únicamente en esta respuesta**. El dueño se la entrega al empleado; el empleado puede cambiarla con `POST /v1/me/password`.
- Correo ya registrado (el correo es único en todo el sistema): `409`, `type` `email-unavailable`, con un mensaje genérico que no revela a qué tienda pertenece.
- Se verifica **en la base** que quien pide el alta siga siendo un `owner` activo; si no, `403`. El rol del token no basta: el token vive hasta 15 minutos después de una baja o una degradación, y crear otro dueño en ese lapso volvería permanente un acceso que debía terminar.
- La respuesta lleva `Cache-Control: no-store` (contiene una contraseña). Enviar `password` o `tenantId` en el cuerpo responde `400`: la contraseña la genera el sistema y la tienda sale del token.
- Emite `UserCreated` y registra el evento de auditoría `user_created`.

**Edición (`PATCH /v1/users/{id}`)**

- `status: "disabled"` es una **baja lógica**: el usuario nunca se borra (sus ventas lo referencian). Revoca **todas** sus sesiones (`revoked_reason` `user_disabled`) y registra `user_disabled`. Con `status: "active"` se reactiva.
- Cambio de `role`: se aplica en el siguiente refresh (el refresh vuelve a leer el rol), como máximo 15 minutos. Registra `user_updated`.
- **Siempre debe existir al menos un `owner` activo.** Desactivar o degradar al último dueño responde `409`, `type` `last-owner`. La verificación es **atómica dentro de la transacción** (dos dueños degradándose al mismo tiempo no pueden dejar la tienda sin dueño).
- Un dueño **no puede cambiar su propio `role` ni su `status`** por este endpoint: `422`, `type` `cannot-modify-self`. Para su contraseña usa `/v1/me/password`.
- Emite `UserUpdated`.

**Restablecer contraseña (`POST /v1/users/{id}/reset-password`)**

```json
// 200
{ "temporaryPassword": "m2Qr…" }
```

- Genera una contraseña temporal nueva (mismas reglas que el alta), revoca **todas** sus sesiones (`revoked_reason` `password_reset`) y limpia el bloqueo por intentos (`failed_login_count = 0`, `locked_until = null`).
- Sobre uno mismo: `422`, `type` `cannot-modify-self` (usar `/v1/me/password`).
- Registra `password_reset`.

**Revocar sesiones (`POST /v1/users/{id}/revoke-sessions`)**: revoca todas sus familias (`revoked_reason` `admin_revoked`) y registra `sessions_revoked`. Idempotente.

## CLI (operador del servidor)

Para lo que no puede hacerse desde la API. Se ejecutan dentro del contenedor (`docker compose exec identidad node dist/cli/<comando>.js`). `--help` imprime el uso.

| Comando | Para qué |
|---|---|
| `create-owner` | Alta de la tienda inicial y su dueño (contraseña temporal impresa una vez) |
| `reset-password --email <correo>` | **Llave de emergencia** (*break-glass*): el dueño olvidó su contraseña y no hay otro dueño. Genera una temporal, revoca sus sesiones, limpia el bloqueo y la imprime una vez. Registra `password_reset` |

## Auditoría (`auth_events`)

Tipos existentes: `login_succeeded`, `login_failed`, `logout`, `token_refreshed`, `token_reuse_detected`, `account_locked`, `password_changed`.
Tipos de la administración: `user_created`, `user_updated`, `user_disabled`, `sessions_revoked`, `password_reset`. La migración `add_user_admin_audit` ya agregó los cinco al enum; hoy solo se registra `user_created`, y los demás llegan con el PR C.

`user_id` es el usuario **afectado** y `actor_user_id` quien hizo el cambio. `actor_user_id` es nulo cuando el cambio lo hizo el propio usuario (login, logout, cambio de su contraseña) o el CLI.

## Eventos publicados (outbox)

`UserCreated`, `UserUpdated`, `TenantUpdated`, escritos en la misma transacción que el cambio. Los consume Reportes. **Nunca** incluyen correo, hash, tokens ni contraseñas temporales.

## Errores del dominio

| `type` | Status | Cuándo |
|---|---|---|
| `account-locked` | 423 | Demasiados intentos fallidos (login o cambio de contraseña) |
| `email-unavailable` | 409 | Alta con un correo ya registrado |
| `last-owner` | 409 | Desactivar o degradar al último dueño activo |
| `cannot-modify-self` | 422 | Cambiar el propio rol o estado, o restablecer la propia contraseña por la administración |

## Fuera del MVP

Recuperación de contraseña por correo (enlace con token de un solo uso; con SES al llegar a AWS), cambio obligatorio de la contraseña temporal en el primer login, desbloqueo manual por el dueño (hoy: esperar 15 min o restablecer la contraseña), alta de tiendas nuevas, MFA.

## Plan de implementación

| PR | Contenido |
|---|---|
| A ✅ | `@Roles()` y `RolesGuard` en `@arcangel/auth` (403); `GET`/`PATCH /v1/tenant` con `TenantUpdated` |
| B ✅ | Migración (valores nuevos de `auth_events`); `GET /v1/users`, `GET /v1/users/{id}`, `POST /v1/users` con contraseña temporal y `UserCreated` |
| C | `PATCH /v1/users/{id}` (regla del último dueño, baja lógica con revocación), `revoke-sessions`, `reset-password`, CLI `reset-password`; smoke de baja y restablecimiento |
