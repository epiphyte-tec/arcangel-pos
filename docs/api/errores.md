# Catálogo de errores

Los errores siguen RFC 9457 (Problem Details): `Content-Type: application/problem+json`,
con `type`, `title`, `status`, `detail` y `requestId`. Los errores HTTP genéricos usan
`"type": "about:blank"`; los de este catálogo, una URL a su sección.

Incluye siempre el `requestId` al reportar un error: permite encontrar la petición en los logs.

## account-locked

- **Status:** 423 Locked
- **Cuándo:** demasiados intentos fallidos de login o de cambio de contraseña (5 en total).
- **Extensiones:** `lockedUntil` (ISO 8601), hasta cuándo dura el bloqueo.
- **Qué hacer:** esperar hasta `lockedUntil`. No reintentar antes: cada intento durante el bloqueo queda registrado.

## email-unavailable

- **Status:** 409 Conflict
- **Cuándo:** alta de un usuario con un correo ya registrado. El correo es único en todo el sistema, así que puede pertenecer a otra tienda; la respuesta no lo revela.
- **Extensiones:** ninguna.
- **Qué hacer:** usar otro correo.

## cannot-modify-self

- **Status:** 422 Unprocessable Content
- **Cuándo:** un dueño intenta sobre sí mismo una operación que solo se permite sobre otros: cambiar su propio `role` o `status` (`PATCH /v1/users/{id}`) o restablecer su propia contraseña (`POST /v1/users/{id}/reset-password`). No es un problema de permisos (tiene permiso para administrar usuarios): es una regla de negocio que garantiza que la tienda nunca se quede sin dueño activo.
- **Extensiones:** ninguna. `detail` explica el caso.
- **Qué hacer:** pedirle el cambio a otro dueño. Para cambiar la propia contraseña, usar `POST /v1/me/password`, que pide la actual.
