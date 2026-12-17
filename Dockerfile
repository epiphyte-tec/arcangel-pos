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
COPY services/identidad/package.json services/identidad/
COPY services/productos/package.json services/productos/
# 2) Dependencias del servicio y del paquete (con devDependencies, para compilar).
RUN npm ci --ignore-scripts \
      --workspace @arcangel/auth --workspace @arcangel/database --workspace @arcangel/health \
      --workspace "$SERVICE"
# 3) Código: primero el paquete, porque el servicio lo importa desde su dist/.
COPY packages packages
COPY services/${SERVICE} services/${SERVICE}
RUN npm run build:packages \
 && test -f packages/auth/dist/index.d.ts \
 && test -f packages/database/dist/index.d.ts \
 && test -f packages/health/dist/index.d.ts \
 && npm run build --workspace "$SERVICE"

# --- deps: solo dependencias de producción ---
FROM ${NODE_IMAGE} AS deps
ARG SERVICE
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/auth/package.json packages/auth/
COPY packages/database/package.json packages/database/
COPY packages/health/package.json packages/health/
COPY services/identidad/package.json services/identidad/
COPY services/productos/package.json services/productos/
RUN npm ci --ignore-scripts --omit=dev --workspace "$SERVICE"

# --- imagen final ---
FROM ${NODE_IMAGE}
ARG SERVICE
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=deps --chown=node:node /repo ./
# El enlace node_modules/@arcangel/auth apunta a packages/auth, donde deps solo
# dejó el package.json: falta el código compilado del paquete.
COPY --from=build --chown=node:node /repo/packages/auth/dist ./packages/auth/dist
COPY --from=build --chown=node:node /repo/packages/database/dist ./packages/database/dist
COPY --from=build --chown=node:node /repo/packages/health/dist ./packages/health/dist
COPY --from=build --chown=node:node /repo/services/${SERVICE}/dist ./services/${SERVICE}/dist
WORKDIR /repo/services/${SERVICE}
USER node
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "dist/main.js"]
