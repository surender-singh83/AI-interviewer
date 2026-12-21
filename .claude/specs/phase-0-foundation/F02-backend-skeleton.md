# F02 — Backend Skeleton (Express)

| Field | Value |
|---|---|
| Status | Done |
| Phase | 0 — Foundation |
| Depends on | F01 |

## 1. Overview
A production-shaped Express + TypeScript API: layered structure, validated config, structured
logging, centralised error handling, database access via Prisma, and API docs.

## 2. Goals
- Clear layering: **route → controller → service → repository (Prisma)**.
- Fail fast on missing/invalid configuration.
- Consistent JSON error shape across all endpoints.

## 3. Out of scope
- Auth (F04), business modules (F05+).

## 4. User stories
- As a **developer**, I want a module template so every feature is structured the same way.
- As an **operator**, I want health endpoints and structured logs to monitor the service.

## 5. Design

### 5.1 Folder layout (`apps/api/src`)
```
config/        env loading + Zod validation
lib/           logger, prisma client, redis client
middleware/    requestId, errorHandler, validate(schema), notFound
modules/<name>/  <name>.routes.ts, .controller.ts, .service.ts, .repository.ts, .schemas.ts, __tests__/
app.ts         express app factory (no listen) — used by tests
server.ts      starts HTTP server, graceful shutdown
```

### 5.2 API endpoints
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/health/live` | none | Process is up |
| GET | `/health/ready` | none | DB + Redis reachable |
| GET | `/docs` | none (non-prod) | OpenAPI UI |

All business routes are mounted under `/api/v1`.

### 5.3 Conventions
- Error response: `{ error: { code, message, details?, requestId } }`.
- Success list response: `{ data: [...], meta: { page, pageSize, total } }`.
- Logger: pino, JSON in prod, pretty in dev; every log line carries `requestId`.
- Security middleware baseline: helmet, CORS allow-list from env, JSON body size limit.

## 6. Implementation steps
- [x] **S1 — App bootstrap**: Express + TS (`tsx` for dev, `tsup` for build), `app.ts` / `server.ts` split. _Check:_ `pnpm --filter api dev` serves on configured port.
- [x] **S2 — Config module**: load `.env`, validate with Zod, export typed `config`. _Check:_ missing required var → process exits with clear message.
- [x] **S3 — Logging + request ID**: pino-http, `x-request-id` propagation. _Check:_ every request log includes requestId.
- [x] **S4 — Error handling**: `AppError` class hierarchy (NotFound, Validation, Unauthorized, Forbidden, Conflict), global handler, 404 handler. _Check:_ thrown `NotFoundError` → 404 with standard shape.
- [x] **S5 — Validation middleware**: `validate({ body, query, params })` using Zod schemas from `packages/shared`. _Check:_ invalid body → 400 with field details.
- [x] **S6 — Prisma setup**: schema file, initial migration (empty baseline), singleton client. _Check:_ `prisma migrate dev` runs against docker Postgres.
- [x] **S7 — Redis client**: singleton with reconnect handling. _Check:_ `/health/ready` reports Redis status.
- [x] **S8 — Health endpoints**: live + ready. _Check:_ stop Postgres → `/health/ready` returns 503.
- [x] **S9 — Security baseline**: helmet, CORS, body limit, basic global rate limit. _Check:_ disallowed origin is rejected.
- [x] **S10 — Sample module**: a `ping` module following the full layer template. _Check:_ serves as the reference for new modules (layout documented in `ping.routes.ts`; a `/new-api-module` skill can be generated from it later).
- [x] **S11 — OpenAPI docs**: generate from Zod schemas (`zod-to-openapi`), serve at `/docs` in non-prod. _Check:_ sample module visible in docs.
- [x] **S12 — Graceful shutdown**: close HTTP server, Prisma, Redis on SIGTERM. _Check:_ no hanging handles on stop.

## 7. Acceptance criteria
- [x] API starts, health endpoints behave correctly with deps up/down.
- [x] All errors follow the standard shape and include `requestId`.
- [x] Sample module has a passing integration test via Supertest.

## 8. Open questions
- Job queue for async LLM work (BullMQ on Redis assumed) — confirm in F07/F10.

## 9. Implementation notes (deviations & decisions)
- **Dependency injection instead of module singletons**: `createApp(deps)` takes `{ config, logger, prisma, redis }`. `server.ts` creates exactly one Prisma and one Redis client per process (the "singleton"); tests inject offline stubs (`src/test/helpers.ts`). DB-backed integration tests move to Testcontainers in F13-S2.
- **Module layout** adds `<name>.openapi.ts` (path registrations) next to routes/controller/service/repository/schemas. Modules are factories (`create<Name>Router(deps)`) that wire repository → service → controller.
- **Prisma 7.10 (stable)**, not npm's `latest` tag (8.0.0-rc). Prisma 7 specifics: URL lives in `prisma.config.ts` (loads `.env` itself), client generated to `src/generated/prisma` (gitignored; Turborepo runs `db:generate` before dev/build/lint/typecheck/test), driver adapter `@prisma/adapter-pg`.
- **Empty baseline migration** `prisma/migrations/0_baseline` was created by hand — `migrate dev` creates nothing for an empty schema. Applied with `prisma migrate dev`.
- **Health endpoints**: `/health/ready` returns `{ status, checks: { database, redis } }` with 200/503 (not the error envelope) so probes can read per-dependency status. Each check has a 2s timeout. Health is mounted before the rate limiter.
- **CORS**: disallowed `Origin` → 403 `FORBIDDEN` in the standard error shape; requests without `Origin` (curl, server-to-server) are allowed.
- **Rate limit**: in-memory, per IP, `RATE_LIMIT_MAX` per `RATE_LIMIT_WINDOW_MS`. Redis-backed stricter limits come with F04-S9.
- **Logging**: request logs carry `requestId` and only method + path (no headers, no query string). Auth headers/cookies redacted; full PII redaction is F12-S3.
- **OpenAPI**: schemas are named with Zod's `.meta({ id })` (no `extendZodWithOpenApi` patching), so `packages/shared` stays OpenAPI-free. `/docs` and `/docs/openapi.json` only when `NODE_ENV !== 'production'`.
- **Graceful shutdown** found and fixed a real issue: keep-alive connections that finish an in-flight request after `server.close()` kept the server open until the 5s keep-alive timeout; idle connections are now swept every 100ms during shutdown. Verified in-process (Windows cannot deliver a real SIGTERM to Node); the real signal path runs in Linux containers (F14).
- **pnpm build approvals**: `prisma` and `@prisma/engines` allowed; `@scarf/scarf` (install-time analytics pulled in by swagger-ui) **denied**. pnpm 12's release-age policy also added `minimumReleaseAgeExclude` entries for very recent commitlint versions in `pnpm-workspace.yaml`.
- New env vars (documented in `apps/api/.env.example`): `BODY_LIMIT`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `TRUST_PROXY`, `SHUTDOWN_TIMEOUT_MS`.
