# Contexto de build: la RAÍZ del repo (docker-compose.yml: context: .).

# --- build: dependencias completas, compilación ---
FROM node:26-alpine AS build
WORKDIR /repo
# Primero solo los manifiestos de TODOS los workspaces: npm ci valida el
# lockfile contra todos, y esta capa se cachea mientras no cambien dependencias.
COPY package.json package-lock.json ./
COPY services/identidad/package.json services/identidad/
COPY services/productos/package.json services/productos/
RUN npm ci --ignore-scripts --workspace identidad
COPY services/identidad services/identidad
RUN npm run build --workspace identidad

# --- deps: solo dependencias de producción ---
FROM node:26-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY services/identidad/package.json services/identidad/
COPY services/productos/package.json services/productos/
RUN npm ci --ignore-scripts --omit=dev --workspace identidad

# --- imagen final ---
FROM node:26-alpine
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=deps --chown=node:node /repo ./
COPY --from=build --chown=node:node /repo/services/identidad/dist ./services/identidad/dist
WORKDIR /repo/services/identidad
USER node
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "dist/main.js"]
