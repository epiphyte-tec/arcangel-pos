# Contexto de build: la RAÍZ del repo (docker-compose.yml: context: .).

# --- build: dependencias completas y compilación ---
FROM node:26-alpine AS build
WORKDIR /repo
# 1) Manifiestos de TODOS los workspaces, antes de instalar: npm crea los enlaces
#    (node_modules/@arcangel/auth -> packages/auth) y esta capa se cachea
#    mientras no cambien dependencias.
COPY package.json package-lock.json ./
COPY packages/auth/package.json packages/auth/
COPY services/identidad/package.json services/identidad/
COPY services/productos/package.json services/productos/
# 2) Dependencias del servicio y del paquete (con devDependencies, para compilar).
RUN npm ci --ignore-scripts --workspace @arcangel/auth --workspace identidad
# 3) Código: primero el paquete, porque Identidad lo importa desde su dist/.
COPY packages/auth packages/auth
COPY services/identidad services/identidad
RUN npm run build --workspace @arcangel/auth \
 && test -f packages/auth/dist/index.d.ts \
 && npm run build --workspace identidad

# --- deps: solo dependencias de producción ---
FROM node:26-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/auth/package.json packages/auth/
COPY services/identidad/package.json services/identidad/
COPY services/productos/package.json services/productos/
RUN npm ci --ignore-scripts --omit=dev --workspace identidad

# --- imagen final ---
FROM node:26-alpine
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=deps --chown=node:node /repo ./
# El enlace node_modules/@arcangel/auth apunta a packages/auth, donde deps solo
# dejó el package.json: falta el código compilado del paquete.
COPY --from=build --chown=node:node /repo/packages/auth/dist ./packages/auth/dist
COPY --from=build --chown=node:node /repo/services/identidad/dist ./services/identidad/dist
WORKDIR /repo/services/identidad
USER node
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "dist/main.js"]
