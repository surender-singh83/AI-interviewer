# F01 — Monorepo Setup

| Field | Value |
|---|---|
| Status | Done |
| Phase | 0 — Foundation |
| Depends on | — |

## 1. Overview
Create the repository skeleton that hosts the Next.js frontend, the Express backend and a shared
package, with consistent tooling (TypeScript, lint, format, scripts) and a local infrastructure stack.

## 2. Goals
- One `pnpm install` + one `pnpm dev` brings up the whole stack locally.
- Shared TypeScript types and Zod schemas consumed by both apps.
- Uniform lint/format/typecheck across all packages.

## 3. Out of scope
- Application features, auth, CI pipeline (F14).

## 4. User stories
- As a **developer**, I want to clone the repo and run everything with two commands so onboarding takes minutes.
- As a **developer**, I want API request/response types shared with the frontend so contract drift is caught at compile time.

## 5. Design

### 5.1 Folder layout
```
apps/web          Next.js (App Router)
apps/api          Express API
packages/shared   types, Zod schemas, constants
packages/config   shared tsconfig / eslint / prettier presets
docker-compose.yml  postgres, redis
```

### 5.2 Tooling
| Concern | Choice |
|---|---|
| Package manager | pnpm workspaces |
| Task runner | Turborepo (`dev`, `build`, `lint`, `typecheck`, `test`) |
| Lint / format | ESLint (flat config) + Prettier |
| Git hygiene | Husky + lint-staged, Conventional Commits |
| Node version | Node 24 LTS (`.nvmrc` = `24`, `engines` ≥ 24.11 — Prisma needs ≥ 22.18), pnpm 12 pinned via `packageManager` (corepack) |

### 5.3 Key rules
- `packages/shared` must have **no** runtime dependency on Express or Next.js.
- Root `.env.example` documents every variable; real `.env` files are gitignored.

## 6. Implementation steps
- [x] **S1 — Init repo**: `git init`, `.gitignore`, `.nvmrc`, `.editorconfig`, root `package.json` with workspaces. _Check:_ `pnpm install` succeeds.
- [x] **S2 — Shared config package**: base `tsconfig`, ESLint and Prettier presets in `packages/config`. _Check:_ presets importable from another package.
- [x] **S3 — Shared package**: create `packages/shared` with a sample Zod schema + inferred type, built with `tsup`. _Check:_ builds to `dist/`.
- [x] **S4 — Placeholder apps**: empty `apps/api` and `apps/web` packages that import from `@aiinterviewer/shared`. _Check:_ `pnpm typecheck` passes.
- [x] **S5 — Turborepo pipeline**: `turbo.json` with `dev/build/lint/typecheck/test`. _Check:_ `pnpm turbo build` runs in dependency order.
- [x] **S6 — Local infra**: `docker-compose.yml` with Postgres 16, Redis 7 and Mailpit (dev SMTP for F04/F06), named volumes, healthchecks. _Check:_ `docker compose up -d` → all healthy.
- [x] **S7 — Env management**: root `.env.example`, per-app `.env.example`. _Check:_ all variables documented.
- [x] **S8 — Git hooks**: Husky + lint-staged (lint + format staged files), commitlint. _Check:_ bad commit message is rejected.
- [x] **S9 — README**: setup, scripts, folder map. _Check:_ fresh clone → running by following README only.

## 7. Acceptance criteria
- [x] Fresh clone → `pnpm install && docker compose up -d && pnpm dev` starts API and web.
- [x] `pnpm lint`, `pnpm typecheck`, `pnpm build` pass at root.
- [x] Changing a type in `packages/shared` causes a type error in a consuming app when misused.

## 8. Open questions
- ~~Monorepo package scope name~~ — resolved: `@aiinterviewer/*` (`pnpm --filter api|web|shared` still works via the unscoped name).

## 9. Implementation notes (deviations & decisions)
- **TypeScript pinned to `~6.0`**: TS 7 (native compiler) is out, but `typescript-eslint` supports `<6.1` only. Revisit when it supports TS 7.
- **Mailpit added in S6**: F04-S7 and F06-S5 send dev email via Mailpit, but no spec provisioned it. UI on :8025, SMTP on :1025.
- **Postgres host port defaults to 5433** (container still 5432): avoids clashing with a locally installed or other-project Postgres on 5432.
- **pnpm 12 blocks dependency build scripts** by default: approved ones are listed under `allowBuilds` in `pnpm-workspace.yaml` (currently `esbuild`). Approve new ones with `pnpm approve-builds <pkg>` after review.
- **`packages/shared` is ESM-only**, built by tsup to `dist/` (with `.d.ts`); Turborepo's `^build` builds it before the apps' dev/lint/typecheck/build.
- **Placeholder apps**: `apps/api` is a bare `node:http` server with `/health/live` (replaced by Express in F02-S1); `apps/web` is a minimal Next.js 16 App Router page (F03-S1 adds `eslint-config-next`, Tailwind, etc.).
- **`pnpm test`** has no test runner yet; Vitest is added in F13-S1.
- `.claude/` and `CLAUDE.md` are in `.prettierignore` to keep hand-maintained spec tables untouched; `next-env.d.ts` is gitignored (generated).
- **Root is ESM (`"type": "module"`)**, which broke the CommonJS hooks in `.claude/hooks/` (they crashed on `require`, so the guardrails were silently disabled from S2 until fixed). Fixed with `.claude/hooks/package.json` → `"type": "commonjs"`. Any new CommonJS script outside a package needs the same treatment or a `.cjs` extension.
- **Hooks run with the developer's shell PATH**: `typecheck-on-stop.js` needs Node 24 + `pnpm` (via `corepack enable`) on PATH. Without pnpm it now prints a warning and skips (exit 0) instead of blocking every turn.
