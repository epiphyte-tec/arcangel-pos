# ADR-0006: Código compartido con npm workspaces

- **Estado:** Aceptado
- **Fecha:** 2026-12-08

## Contexto
La validación de JWT (verificador, guard, decoradores) ya existe en Identidad y la necesitan
Productos, Ventas y Reportes. Copiarla obligaría a corregir cada fallo de seguridad en cuatro
lugares. También están duplicados `database/` y `health/`.

## Opciones consideradas
1. **Copiar el código en cada servicio:** simple, pero cada corrección hay que replicarla a mano.
2. **Dependencia `file:`** hacia `packages/`: cada paquete puede terminar con su propia copia de
   `@nestjs/core`, y Nest falla al resolver dependencias (las clases de dos copias son distintas).
3. **npm workspaces:** un solo `node_modules` y un solo lockfile en la raíz; los paquetes internos
   quedan enlazados sin duplicar dependencias.
4. **Nx / Turborepo:** caché de builds y grafo de tareas; demasiado para 4 servicios y 1–3 paquetes.

## Decisión
npm workspaces (`packages/*`, `services/*`), con lockfile único en la raíz. Los Dockerfiles se
construyen con la raíz del repo como contexto, y `.dockerignore` de la raíz excluye secretos.

## Consecuencias
- Una corrección en `packages/` llega a todos los servicios en el siguiente build.
- Los servicios ya no son proyectos npm independientes: las dependencias se instalan desde la raíz.
- El Dockerfile único copia los package.json de los workspaces. Un paquete que se usa en producción agrega tres líneas: su manifiesto en los stages `build` y `deps`, y el COPY de su `dist/` en la imagen final. Un paquete solo de desarrollo (como `@arcangel/testing`) agrega una: su manifiesto en `build`.
- El CI construye las imágenes, pero no las arranca: un COPY de `dist/` faltante solo se descubre al levantar el contenedor.
- Los paquetes se compilan antes que los servicios, y entre ellos en orden de dependencia (`@arcangel/health` usa `auth` y `database`). npm no lo deduce: el orden está escrito en dos lugares de la raíz, el script `build:packages` (Dockerfile y job de integración) y la lista `workspaces` (`npm run build`). Al agregar un paquete, va en ambos, después de los paquetes que usa.
- Si los builds se vuelven lentos, reevaluar Nx o Turborepo.
