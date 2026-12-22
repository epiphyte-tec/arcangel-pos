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

- Campos editables: `displayName`, `role` y `status`, todos opcionales. El **correo no es editable**: es el identificador de login y es único en todo el sistema. Un cuerpo vacío (`{}`), un campo en `null` o un campo no editable (`email`, `tenantId`) responden `400`.
- Enviar los valores actuales responde `200` con el usuario, sin escribir ni registrar nada.
- `status: "disabled"` es una **baja lógica**: el usuario nunca se borra (sus ventas lo referencian). Revoca **todas** sus sesiones (`revoked_reason` `user_disabled`) y registra `user_disabled`. Con `status: "active"` se reactiva y registra `user_updated`; sus sesiones anteriores no reviven, tiene que iniciar sesión de nuevo.
- Cambio de `displayName` o de `role`: registra `user_updated`. El rol nuevo se aplica en el siguiente refresh (el refresh vuelve a leer el rol), como máximo 15 minutos.
- Un dueño **no puede cambiar su propio `role` ni su `status`**: `422`, `type` `cannot-modify-self`. Sí puede cambiar su propio `displayName`.
- **Siempre queda al menos un `owner` activo**, sin necesidad de contar dueños:
  - quien edita es un dueño activo verificado **en la base** dentro de la transacción (no basta el rol del token);
  - no puede cambiar su propio rol ni su estado;
  - las ediciones de usuarios de una tienda van en fila (bloqueo de la fila de `tenants`).

  Entonces, después de cualquier edición, quien la hizo sigue siendo dueño activo. Si dos dueños se dan de baja mutuamente a la vez, uno lo logra y el otro recibe `403`: cuando le toca su turno, ya no es dueño activo.
- Emite `UserUpdated` con el estado completo (`displayName`, `role`, `status`).

**Restablecer contraseña (`POST /v1/users/{id}/reset-password`)**

```json
// 200
{ "temporaryPassword": "m2Qr…" }
```

- Genera una contraseña temporal nueva (mismas reglas que el alta), revoca **todas** sus sesiones (`revoked_reason` `password_reset`) y limpia el bloqueo por intentos (`failed_login_count = 0`, `locked_until = null`).
- La respuesta lleva `Cache-Control: no-store` (contiene una contraseña).
- Sobre uno mismo: `422`, `type` `cannot-modify-self` (usar `/v1/me/password`, que pide la contraseña actual).
- Un usuario dado de baja sigue sin poder entrar: la contraseña cambia, pero el login lo rechaza hasta que un dueño lo reactive.
- Registra `password_reset`. **No publica evento** en el outbox: la contraseña no es parte del estado que copian otros servicios.

**Revocar sesiones (`POST /v1/users/{id}/revoke-sessions`)**: revoca todas sus familias (`revoked_reason` `admin_revoked`) y registra `sessions_revoked`. Idempotente: si no había sesiones vivas, responde igual (`204`) y no registra evento. Se permite sobre uno mismo (p. ej. el dueño perdió un dispositivo); su access token actual sigue vivo hasta 15 minutos.

## CLI (operador del servidor)

Para lo que no puede hacerse desde la API. Se ejecutan dentro del contenedor (`docker compose exec identidad node dist/cli/<comando>.js`). `--help` imprime el uso.

| Comando | Para qué |
|---|---|
| `create-owner` | Alta de la tienda inicial y su dueño (contraseña temporal impresa una vez) |
| `reset-password --email <correo>` | **Llave de emergencia** (*break-glass*): el dueño olvidó su contraseña y no hay otro dueño. Genera una temporal, revoca sus sesiones, limpia el bloqueo y la imprime una vez. Registra `password_reset` |

```bash
docker compose exec identidad node dist/cli/reset-password.js --email dueno@ejemplo.com
```

Busca al usuario por correo con `app.auth_lookup` (solo lectura, la única forma de encontrarlo sin conocer su tienda) y escribe después con el tenant del usuario. Si el usuario está dado de baja, avisa por stderr: la contraseña cambia, pero no podrá entrar hasta que un dueño lo reactive. Códigos de salida: `0` éxito, `1` falló al ejecutar (p. ej. correo inexistente), `2` error de uso.

**¿Quién perdió su contraseña?**

| Quién | Cómo se recupera |
|---|---|
| Un vendedor | Cualquier dueño activo: `POST /v1/users/{id}/reset-password` |
| Un dueño, y hay otro dueño activo | El otro dueño, por la API (no puede hacérselo a sí mismo) |
| El único dueño | El operador del servidor: CLI `reset-password` |
| Alguien que la recuerda y quiere cambiarla | Él mismo: `POST /v1/me/password` (pide la actual) |

## Auditoría (`auth_events`)

Tipos existentes: `login_succeeded`, `login_failed`, `logout`, `token_refreshed`, `token_reuse_detected`, `account_locked`, `password_changed`.
Tipos de la administración: `user_created`, `user_updated`, `user_disabled`, `sessions_revoked`, `password_reset`. Los cinco se registran (migración `add_user_admin_audit`).

`user_id` es el usuario **afectado** y `actor_user_id` quien hizo el cambio. `actor_user_id` es nulo cuando el cambio lo hizo el propio usuario (login, logout, cambio de su contraseña) o el CLI. Las operaciones de administración siempre lo llevan, también cuando son sobre uno mismo (cambiar su `displayName`, cerrar sus sesiones).

## Eventos publicados (outbox)

`UserCreated`, `UserUpdated`, `TenantUpdated`, escritos en la misma transacción que el cambio. Los consume Reportes. **Nunca** incluyen correo, hash, tokens ni contraseñas temporales.

## Errores del dominio

| `type` | Status | Cuándo |
|---|---|---|
| `account-locked` | 423 | Demasiados intentos fallidos (login o cambio de contraseña) |
| `email-unavailable` | 409 | Alta con un correo ya registrado |
| `cannot-modify-self` | 422 | Cambiar el propio rol o estado, o restablecer la propia contraseña por la administración |

## Fuera del MVP

Recuperación de contraseña por correo (enlace con token de un solo uso; con SES al llegar a AWS), cambio obligatorio de la contraseña temporal en el primer login, desbloqueo manual por el dueño (hoy: esperar 15 min o restablecer la contraseña), alta de tiendas nuevas, MFA.

## Plan de implementación

| PR | Contenido |
|---|---|
| A ✅ | `@Roles()` y `RolesGuard` en `@arcangel/auth` (403); `GET`/`PATCH /v1/tenant` con `TenantUpdated` |
| B ✅ | Migración (valores nuevos de `auth_events`); `GET /v1/users`, `GET /v1/users/{id}`, `POST /v1/users` con contraseña temporal y `UserCreated` |
| C ✅ | `PATCH /v1/users/{id}` (siempre un dueño activo, baja lógica con revocación), `revoke-sessions`, `reset-password`, CLI `reset-password`; smoke de baja y restablecimiento |
