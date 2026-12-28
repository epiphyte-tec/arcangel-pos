# Dockerfile único para todos los servicios. El servicio se elige con un argumento:
#   docker build --build-arg SERVICE=productos .
# Contexto de build: la RAÍZ del repo (ADR-0006).
ARG NODE_IMAGE=node:26-alpine

# --- build: dependencias completas y compilación ---
FROM ${NODE_IMAGE} AS build
ARG SERVICE
WORKDIR /repo
# Falla de inmediato si no se indicó el servicio, en lugar de un error confuso más adelante.
RUN test -n "$SERVICE" || (echo "Falta --build-arg SERVICE=<servicio>" && exit 1)
# 1) Manifiestos de TODOS los workspaces, antes de instalar (enlaces de workspaces y caché).
COPY package.json package-lock.json ./
COPY packages/auth/package.json packages/auth/
COPY packages/database/package.json packages/database/
COPY packages/health/package.json packages/health/
COPY packages/http/package.json packages/http/
COPY packages/problem-details/package.json packages/problem-details/
COPY packages/testing/package.json packages/testing/
COPY services/identidad/package.json services/identidad/
COPY services/productos/package.json services/productos/
# 2) Dependencias de TODOS los workspaces, con devDependencies para compilar.
#    Este stage se descarta: instalar todo es más simple que listar workspaces,
#    y no agrega nada a la imagen final. (El orden de compilación no depende de
#    esta línea: lo fija el script build:packages del package.json de la raíz.)
RUN npm ci --ignore-scripts
# 3) Código: primero los paquetes, porque el servicio los importa desde su dist/.
COPY packages packages
COPY services/${SERVICE} services/${SERVICE}
# build:packages compila los paquetes en orden de dependencia. El for verifica que
# CADA paquete haya generado su dist/ (incluidos los que se agreguen después):
# tsc puede terminar con código 0 sin generar nada (lección del tsbuildinfo).
RUN npm run build:packages \
 && for p in packages/*/; do test -f "${p}dist/index.d.ts" || { echo "Falta ${p}dist"; exit 1; }; done \
 && npm run build --workspace "$SERVICE"

# --- deps: solo dependencias de producción del servicio ---
FROM ${NODE_IMAGE} AS deps
ARG SERVICE
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/auth/package.json packages/auth/
COPY packages/database/package.json packages/database/
COPY packages/health/package.json packages/health/
COPY packages/http/package.json packages/http/
COPY packages/problem-details/package.json packages/problem-details/
COPY services/identidad/package.json services/identidad/
COPY services/productos/package.json services/productos/
RUN npm ci --ignore-scripts --omit=dev --workspace "$SERVICE"

# --- imagen final ---
FROM ${NODE_IMAGE}
ARG SERVICE
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=deps --chown=node:node /repo ./
# Los enlaces node_modules/@arcangel/* apuntan a packages/*, donde deps solo dejó
# el package.json: falta el código compilado de cada paquete. Solo se copia dist/:
# la imagen de producción no lleva código fuente, pruebas ni configuración de TS.
COPY --from=build --chown=node:node /repo/packages/auth/dist ./packages/auth/dist
COPY --from=build --chown=node:node /repo/packages/database/dist ./packages/database/dist
COPY --from=build --chown=node:node /repo/packages/health/dist ./packages/health/dist
COPY --from=build --chown=node:node /repo/packages/http/dist ./packages/http/dist
COPY --from=build --chown=node:node /repo/packages/problem-details/dist ./packages/problem-details/dist
COPY --from=build --chown=node:node /repo/services/${SERVICE}/dist ./services/${SERVICE}/dist
WORKDIR /repo/services/${SERVICE}
USER node
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "dist/main.js"]
