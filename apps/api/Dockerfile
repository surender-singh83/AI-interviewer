# syntax=docker/dockerfile:1.7
# F14-S2 — API and worker images (multi-stage, non-root). Build from the repository root:
#   docker build -f apps/api/Dockerfile --target api     -t aiinterviewer-api .
#   docker build -f apps/api/Dockerfile --target worker  -t aiinterviewer-worker .
#   docker build -f apps/api/Dockerfile --target migrate -t aiinterviewer-migrate .
# One build, three targets: `api` serves HTTP with background jobs off, `worker` runs the BullMQ
# consumers and schedulers (template generation, evaluation, session timers, retention), and
# `migrate` applies Prisma migrations once per release. No secrets are baked in: every setting
# comes from the environment at run time.

ARG NODE_VERSION=24.14.0

FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    HUSKY=0 \
    CI=true
RUN corepack enable
WORKDIR /repo

# Dependencies only, so this layer is cached until a manifest or the lockfile changes.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "api..."

FROM deps AS build
COPY packages/config packages/config
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @aiinterviewer/shared build \
 && pnpm --filter api exec prisma generate \
 && pnpm --filter api build
# Production dependencies plus the built output, with workspace packages copied in.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter api deploy --prod --legacy /out \
 && cp -r apps/api/dist /out/dist

# Applies migrations, then exits (run once per release, before the new api/worker start).
FROM build AS migrate
WORKDIR /repo/apps/api
USER node
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    STORAGE_LOCAL_DIR=/app/storage
WORKDIR /app
COPY --from=build --chown=node:node /out ./
RUN mkdir -p /app/storage && chown node:node /app/storage
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/server.js"]

FROM runtime AS worker
# The worker also answers /health for its health check; do not route public traffic to it.
ENV WORKERS_ENABLED=true

FROM runtime AS api
ENV WORKERS_ENABLED=false
