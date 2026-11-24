# ADR-0005: Nginx como API Gateway

- **Estado:** Aceptado
- **Fecha:** 2026-11-24

## Contexto
Los fronts (web y POS móvil) necesitan una sola URL de entrada para los cuatro servicios. El gateway debe enrutar por prefijo (`/api/<servicio>/*`), manejar CORS, limitar peticiones (sobre todo en el login) y generar un `X-Request-Id` para rastrear cada petición. No debe tener lógica de negocio. Debe correr igual en local, en el servidor permanente de bajo costo y en AWS, con consumo mínimo de recursos.

## Opciones consideradas
1. **Nginx** — proxy inverso más usado de la industria; muy ligero; enrutamiento, límite de peticiones (`limit_req`) y `$request_id` incluidos; configuración en un archivo de texto versionable. HTTPS automático no viene incluido.
2. **Traefik** — se configura solo leyendo etiquetas de los contenedores y obtiene certificados HTTPS automáticamente; pero no genera `X-Request-Id` sin plugins y su configuración por etiquetas queda repartida en el `docker-compose.yml`.
3. **Caddy** — configuración mínima y HTTPS automático; menos común en empresas.
4. **Gateway propio en NestJS** — flexible, pero es otro servicio que mantener y tienta a meter lógica de negocio donde no va.
5. **AWS API Gateway** — gestionado, pero solo existe en AWS: el entorno permanente fuera de AWS no podría usarlo.

## Decisión
**Nginx** en su propio contenedor, con la configuración en `infra/gateway/nginx.conf`:
- Enruta `/api/identidad|productos|ventas|reportes/*` al servicio correspondiente y quita el prefijo.
- Genera `X-Request-Id` (si no viene) y lo pasa a los servicios.
- Límite de peticiones general, y uno estricto en `POST /api/identidad/v1/auth/login`.
- CORS solo para los orígenes de los fronts.
- **No valida el JWT**: cada servicio lo valida (ADR-0002). El gateway no es la única línea de defensa.

## Consecuencias
- Un componente más, pero muy ligero y sin código propio: solo configuración.
- Los servicios no se exponen directamente; solo el gateway publica un puerto.
- HTTPS queda fuera del gateway por ahora: en local no hace falta; en el servidor permanente se agregará con certificados de Let's Encrypt; en AWS lo resolverá el balanceador de carga. Se decide en el ADR de despliegue.
- Si un día se necesita lógica por front (agregar datos de varios servicios), se agrega un BFF detrás del gateway, sin cambiarlo.
