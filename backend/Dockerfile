# syntax=docker/dockerfile:1
# Build from the repository root (the backend depends on the `shared` workspace):
#   docker build -f backend/Dockerfile -t thara-api .

ARG NODE_IMAGE=node:20-bookworm-slim

# ---- 1. build: all dependencies, compile shared + backend, generate the Prisma client ----
FROM ${NODE_IMAGE} AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

# Manifests first so the dependency layer is cached until a package.json or the lockfile changes.
# admin and mobile manifests are required because npm validates the whole workspace list against the lockfile.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY admin/package.json admin/
COPY mobile/package.json mobile/
RUN npm ci --workspace=backend --workspace=@ecomm/shared --include-workspace-root=false

COPY shared shared
COPY backend backend
RUN npm run build --workspace=backend \
 && cd backend && npx prisma generate

# ---- 2. prod-deps: production dependencies only ----
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY admin/package.json admin/
COPY mobile/package.json mobile/
RUN npm ci --omit=dev --workspace=backend --workspace=@ecomm/shared --include-workspace-root=false \
 && npm cache clean --force
# The generated client (and query engine) comes from the build stage.
COPY --from=build /app/node_modules/.prisma node_modules/.prisma

# ---- 3. runtime: small, non-root ----
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=4000
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini && rm -rf /var/lib/apt/lists/*

COPY --from=prod-deps --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/shared/package.json shared/package.json
COPY --from=build --chown=node:node /app/shared/dist shared/dist
COPY --from=build --chown=node:node /app/backend/package.json backend/package.json
COPY --from=build --chown=node:node /app/backend/dist backend/dist
# Schema + migrations are needed by the release step: `prisma migrate deploy` (never at container start).
COPY --from=build --chown=node:node /app/backend/prisma backend/prisma

USER node
WORKDIR /app/backend
EXPOSE 4000

# Liveness only (/health never touches the database). The platform's readiness check should use /ready.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# tini forwards SIGTERM to node, so the graceful shutdown (task 2.6) actually runs on deploys.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.js"]
