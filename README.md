# AI Interviewer

AI-conducted, text-based job interviews. Recruiters create jobs, the AI generates an interview plan,
candidates take a live chat interview via an invite link, and the AI produces evidence-backed scores
that recruiters review. Scores are **decision support only** — a human always decides.

Feature scope and build order live in [`.claude/specs/`](.claude/specs/README.md).

## Prerequisites

| Tool    | Version                                 | Notes                                                              |
| ------- | --------------------------------------- | ------------------------------------------------------------------ |
| Node.js | **24 LTS** (≥ 24.11)                    | See `.nvmrc`. With nvm-windows: `nvm install 24` then `nvm use 24` |
| pnpm    | 12 (pinned in `packageManager`)         | Run `corepack enable` once — corepack then provides the right pnpm |
| Docker  | Docker Desktop / Engine with Compose v2 | Runs Postgres, Redis and Mailpit locally                           |
| Git     | any recent                              | Commit hooks need Node 24 + pnpm on your `PATH`                    |

## Quick start

```bash
pnpm install                       # installs all workspaces and sets up git hooks
cp .env.example .env               # local infra settings (docker compose)
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
docker compose up -d               # Postgres 16, Redis 7, Mailpit — wait until all are "healthy"
pnpm --filter api db:migrate        # apply Prisma migrations to the local database
pnpm dev                           # API on http://localhost:4000, web on http://localhost:3000
```

Check it works:

- API: <http://localhost:4000/health/ready> returns `{"status":"ok","checks":{"database":"up","redis":"up"}}`
- API docs (non-production only): <http://localhost:4000/docs>
- Web: <http://localhost:3000>
- Captured dev emails: <http://localhost:8025> (Mailpit)

> Port clash? Change `POSTGRES_PORT`, `REDIS_PORT` or the Mailpit ports in `.env`, and update
> `DATABASE_URL` / `REDIS_URL` in `apps/api/.env` to match. Postgres defaults to host port **5433**
> so it does not collide with a locally installed Postgres on 5432.

## Scripts (run from the repo root)

| Command                                                                        | What it does                                                                                                                      |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                                                     | Runs every app in watch mode (Turborepo builds `packages/shared` first)                                                           |
| `pnpm build`                                                                   | Production build of all packages, in dependency order                                                                             |
| `pnpm lint`                                                                    | ESLint in every package, plus root tooling files                                                                                  |
| `pnpm typecheck`                                                               | `tsc --noEmit` in every package                                                                                                   |
| `pnpm test`                                                                    | Runs all test suites                                                                                                              |
| `pnpm eval` / `pnpm eval -- --fake`                                            | LLM evals against the real API (costs money) / offline harness dry run                                                            |
| `pnpm --filter api test:coverage`                                              | API tests with the coverage gate (F13-S9)                                                                                         |
| `pnpm e2e` / `pnpm e2e:smoke`                                                  | Playwright journeys with the demo AI (needs `docker compose up -d`; set `E2E_BROWSER_CHANNEL=msedge` to use an installed browser) |
| `bash load/run.sh 50`                                                          | k6 smoke load test, 50 concurrent interviews (see `load/README.md`)                                                               |
| `docker compose -f docker-compose.yml -f docker-compose.app.yml up -d --build` | Builds and runs the api, worker and web images locally (see the file header for required variables)                               |
| `pnpm format` / `pnpm format:check`                                            | Prettier write / check                                                                                                            |
| `pnpm --filter <api\|web\|shared> <script>`                                    | Run a script in one package                                                                                                       |
| `pnpm --filter api db:migrate` / `db:generate` / `db:studio`                   | Prisma: create+apply migrations / regenerate client / browse data                                                                 |

## Repository layout

```
apps/
  api/                Express + TypeScript API (owns the database via Prisma)
  web/                Next.js App Router frontend
packages/
  shared/             Zod schemas, inferred types and constants used by both apps
  config/             Shared tsconfig, ESLint and Prettier presets
.claude/
  specs/              Feature specs — source of truth for scope and build order
  hooks/, settings.json  Claude Code guardrails
docker-compose.yml    Local Postgres, Redis, Mailpit
turbo.json            Task pipeline (dev, build, lint, typecheck, test)
```

`packages/shared` is built with tsup to `dist/`; the apps consume the built output, and Turborepo
runs `^build` first, so a type change in `shared` is checked in both apps.

## Conventions

- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/), enforced by commitlint,
  with the spec step in the subject, e.g. `feat(api): job CRUD [F05-S3]`. Allowed scopes: `api`,
  `web`, `shared`, `config`, `infra`, `specs`, `deps`, `ci`, `claude`.
- **Pre-commit:** lint-staged runs ESLint `--fix` and Prettier on staged files.
- **Secrets:** never commit `.env` files; document every variable in the matching `.env.example`.
  Deployed environments use AWS Secrets Manager / Azure Key Vault.
- **Test data only:** never use real candidate data in fixtures or seeds (use e.g.
  `jane.doe@example.com`).
- More detail for contributors (and Claude Code) is in [`CLAUDE.md`](CLAUDE.md).

## Troubleshooting

- **`pnpm: command not found`** — run `corepack enable` (Node 24). If that needs admin rights on
  Windows, use `corepack enable --install-directory <a folder on your PATH>`.
- **Commit hook fails with an engine / Node version error** — your shell is on an older Node; switch
  to Node 24 (`nvm use 24`).
- **`ERR_PNPM_IGNORED_BUILDS`** — a new dependency wants to run an install script. Review it, then
  approve with `pnpm approve-builds <package>` (recorded under `allowBuilds` in
  `pnpm-workspace.yaml`).
