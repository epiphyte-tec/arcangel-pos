# ADR-0002: Servicio de Identidad propio basado en estándares (JWT / JWKS)

- **Estado:** Aceptado
- **Fecha:** 2026-11-11 (actualizado 2026-12-18)

## Contexto
Todos los servicios deben estar protegidos: cada petición necesita un usuario autenticado, su tienda (`tenant_id`) y su rol. El sistema debe correr en un entorno permanente de costo casi nulo (un servidor pequeño) y no depender de un proveedor de nube.

## Opciones consideradas
1. **Amazon Cognito** — seguridad gestionada y práctica de AWS, pero solo existe en AWS: el entorno permanente fuera de AWS no podría usarlo.
2. **Keycloak** — gratuito, estándar y portable, pero pesado (Java): en un servidor pequeño consumiría más memoria que el resto del sistema.
3. **Servicio propio** — ligero y portable; la responsabilidad de seguridad recae en el proyecto.

## Decisión
Servicio de Identidad propio que **sigue los estándares** de la industria:
- Contraseñas con **Argon2**.
- **Access token JWT** de vida corta (~15 min), firmado con **llave asimétrica**; llave pública publicada en `/.well-known/jwks.json`.
- Claims: `sub` (usuario), `tenant_id`, `role`, `sid` (sesión), más los estándar `iss`, `aud`, `iat`, `exp` y `jti`.
- **Refresh token** de vida larga, guardado hasheado, con **rotación** en cada uso y revocable.
- Cada servicio valida el JWT localmente con la llave pública, sin llamar a Identidad en cada petición.
- Sin criptografía propia: solo librerías probadas para hash, firma y validación.
- **Bloqueo temporal por intentos fallidos** (`failed_login_count`, `locked_until`): se adelanta al MVP por su bajo costo.
- **Excepción controlada a Row-Level Security:** en el login (búsqueda por correo), el refresh y el logout (búsqueda por hash del token) todavía no se conoce el tenant. Lo mismo ocurre en el CLI `reset-password` (llave de emergencia), que busca al usuario por correo. Solo en esas transacciones el servicio activa `app.auth_lookup = 'on'`, que permite **leer** `tenants`, `users` y `refresh_tokens` sin tenant. Cualquier escritura sigue exigiendo el tenant.

## Consecuencias
- Portable a cualquier entorno; consumo de recursos mínimo.
- Como sigue estándares, puede reemplazarse por Cognito o Keycloak cambiando configuración en los demás servicios.
- **Pendiente para después del MVP:** recuperación de contraseña por correo, MFA, rotación de llaves de firma.
- Nota: en una empresa con equipo y presupuesto, la recomendación sería un proveedor gestionado. Aquí se elige servicio propio por costo, portabilidad y aprendizaje.

### Sesiones (fase 5)
- Rotación de refresh tokens con detección de reúso: un token ya canjeado revoca toda su familia.
- Vida máxima absoluta de la sesión: 14 días desde el login. La rotación hereda `expires_at`, no lo extiende.
- Después de un logout, el access token sigue siendo válido hasta su expiración (máximo 15 min). Es el costo aceptado de JWT sin estado. Las operaciones que volverían permanente un acceso (alta de usuarios) verifican además en la base que el actor siga activo.
- El cliente debe hacer un solo refresh a la vez: dos refresh simultáneos con el mismo token se interpretan como reúso y cierran la sesión.
- Login, refresh y revocación se ordenan por la fila del usuario, para que ninguna sesión sobreviva a una revocación simultánea (cambio o restablecimiento de contraseña, baja). Quien revoca modifica primero la fila del usuario y después sus tokens. El login exige en su `UPDATE` el hash que verificó con Argon2 y el estado activo: si la contraseña cambió en medio, afecta 0 filas y no crea la sesión. El refresh bloquea la fila con `FOR SHARE` antes de canjear su token: o espera a la revocación y encuentra su token revocado, o termina antes y su token nuevo también se revoca.

### Contraseñas y cuenta propia (fase 5B)
- Política: mínimo 12 y máximo 200 caracteres, **sin reglas de composición** (NIST SP 800-63B: la longitud aporta más que "una mayúscula y un símbolo").
- `POST /v1/me/password` pide la contraseña actual aunque haya un token válido: un access token robado no basta para quedarse con la cuenta.
- Un fallo de la contraseña actual suma al **mismo contador de bloqueo** que el login; si no, el endpoint permitiría fuerza bruta con un token robado.
- La contraseña actual incorrecta responde **400**, no 401, para que el cliente no confunda el error con una sesión vencida.
- El cambio revoca todas las sesiones del usuario **excepto la actual**, identificada por el claim `sid` (el `family_id` de la sesión).
- Todo endpoint exige JWT por defecto (guard global); los públicos se declaran con `@Public()`.
- Pendiente: revisar las contraseñas nuevas contra listas de contraseñas filtradas.

### Administración y recuperación de acceso (fase 7)
- La administración (tienda y usuarios) es solo para `owner`, con `@Roles('owner')` y un `RolesGuard` en `@arcangel/auth`: un `seller` recibe 403.
- **Contraseñas temporales generadas por el sistema** (alta de usuario y restablecimiento), mostradas una sola vez. El dueño nunca escoge contraseñas por otros. Cambiarla en el primer login es opcional en el MVP; hacerlo obligatorio queda para después.
- **Baja lógica:** un usuario nunca se borra (sus ventas lo referencian); `disabled` revoca todas sus sesiones y se puede reactivar.
- **Siempre al menos un `owner` activo**, verificado de forma atómica en la transacción; un dueño no puede cambiar su propio rol ni su estado.
- **Recuperación de acceso sin correo en el MVP:** el dueño restablece la contraseña de un empleado (nueva temporal, revoca sesiones, limpia el bloqueo); si el único dueño olvida la suya, el operador del servidor usa el CLI `reset-password` (llave de emergencia). La recuperación por correo llegará con un proveedor de correo (SES en AWS).
- El desbloqueo manual por el dueño queda fuera del MVP: el bloqueo expira solo en 15 minutos, o se restablece la contraseña.
