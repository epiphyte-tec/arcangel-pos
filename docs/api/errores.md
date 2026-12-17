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
