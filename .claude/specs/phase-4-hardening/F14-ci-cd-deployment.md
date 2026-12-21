# F14 — CI/CD & Deployment

| Field | Value |
|---|---|
| Status | In Progress — S2/S3 built; S1 and S4+ **blocked on cloud provider decision** |
| Phase | 4 — Hardening |
| Depends on | F01, cloud decision (AWS vs Azure) |

## 1. Overview
Automated pipeline from PR to production: quality gates, container builds, database migrations,
environment promotion (dev → staging → prod), observability and rollback.

## 2. Goals
- Every PR validated automatically; main is always deployable.
- Reproducible container images for API and web.
- Zero-downtime deploys with safe, automated migrations.
- Logs, metrics, traces and alerts in place before first customer.

## 3. Out of scope
- Multi-region active-active, autoscaling tuning beyond basics.

## 4. User stories
- As a **developer**, I want PR checks to tell me quickly if I broke something.
- As a **release owner**, I want one-click promotion from staging to prod and one-click rollback.
- As an **operator**, I want alerts when error rate, latency or LLM failures spike.

## 5. Design

### 5.1 Pipeline (GitHub Actions or Azure DevOps — choose with cloud)
| Stage | Trigger | Steps |
|---|---|---|
| PR checks | Pull request | install (cached) → lint → typecheck → unit/integration → component → E2E smoke → build → secret & dependency scan |
| Build & publish | Merge to `main` | Docker build `api` & `web` → tag with git SHA → push to registry |
| Deploy staging | After publish | Run Prisma migrations → deploy → smoke tests |
| Deploy prod | Manual approval | Migrations → deploy → smoke → auto-rollback on failed health |
| Nightly | Schedule | Full E2E + LLM evals (F13) |

### 5.2 Hosting options (decide one)
| Component | AWS option | Azure option |
|---|---|---|
| API + worker containers | ECS Fargate | Azure Container Apps |
| Web (Next.js) | ECS Fargate or Amplify | Azure Container Apps / Static Web Apps |
| Postgres | RDS PostgreSQL | Azure Database for PostgreSQL Flexible |
| Redis | ElastiCache | Azure Cache for Redis |
| Files | S3 | Blob Storage |
| Secrets | Secrets Manager | Key Vault |
| Email | SES | Azure Communication Services |
| Observability | CloudWatch + OpenTelemetry | Azure Monitor / App Insights + OpenTelemetry |
| LLM access | Anthropic API or Amazon Bedrock | Anthropic API |

### 5.3 Key rules
- Infrastructure as Code (Terraform or Bicep/CDK) — no manual console changes.
- Migrations must be backward compatible (expand → migrate → contract).
- Separate API process and **worker** process (queue consumers for F08/F10).
- No secrets in pipeline YAML — use OIDC federation to the cloud.

## 6. Implementation steps
- [ ] **S1 — Decide cloud & CI platform**; record decision in `docs/adr/0001-cloud.md`. _Check:_ ADR approved.
- [x] **S2 — Dockerfiles** (multi-stage, non-root) for api, worker, web. _Check:_ images run locally via compose.
- [ ] **S3 — PR pipeline** with caching and all quality gates. _Check:_ failing test blocks merge.
- [ ] **S4 — IaC for staging**: network, DB, Redis, storage, containers, secrets. _Check:_ `apply` creates env from scratch.
- [ ] **S5 — Build & deploy to staging** on merge, with migrations step. _Check:_ merged change live on staging.
- [ ] **S6 — Swap storage/email adapters** to cloud implementations (from F05/F06 abstractions). _Check:_ uploads + emails work on staging.
- [ ] **S7 — Observability**: OpenTelemetry traces, structured logs shipping, dashboards (API latency, error rate, LLM latency/cost, queue depth). _Check:_ dashboard shows staging traffic.
- [ ] **S8 — Alerts**: 5xx rate, p95 latency, LLM failure rate, queue backlog, DB CPU. _Check:_ test alert fires.
- [ ] **S9 — Prod environment** via same IaC + manual approval gate. _Check:_ prod deploy from pipeline.
- [ ] **S10 — Rollback runbook** + automated rollback on failed health check. _Check:_ rollback drill on staging.
- [ ] **S11 — Backups & restore drill** for Postgres. _Check:_ restore to new instance succeeds.
- [ ] **S12 — Nightly job** (full E2E + evals). _Check:_ report artefact published.

## 7. Acceptance criteria
- [ ] Merge to main → staging automatically; prod via approval; rollback in < 5 min.
- [ ] No long-lived cloud credentials in CI.
- [ ] Dashboards and alerts live before first external user.

## 8. Open questions
- AWS or Azure? GitHub Actions or Azure DevOps?
- Data residency (India / EU / US) for candidate data?

## 9. Implementation notes
- **S2 — container images** (2026-12-16; cloud-neutral, so built before S1):
  - `apps/api/Dockerfile`: one multi-stage build, three targets. `api` (HTTP, `WORKERS_ENABLED=false`), `worker` (same image with `WORKERS_ENABLED=true`: template generation, evaluation, session timers and the retention purge; it still answers `/health` for its health check and must not get public traffic), `migrate` (`prisma migrate deploy`, run once per release before the new api/worker start). Runtime: `node:24-bookworm-slim`, user `node`, `pnpm deploy --prod` output plus `dist`, HEALTHCHECK on `/health/live`. No secrets in images; everything comes from the environment.
  - `apps/web/Dockerfile`: Next.js standalone output (enabled only when `NEXT_OUTPUT=standalone`, so local and CI `next start` are unchanged), user `node`. `NEXT_PUBLIC_API_URL` is a build argument because it is compiled into the bundle: one image per environment.
  - `.dockerignore` keeps `.env` files, `storage/`, `node_modules` and build output out of the context.
  - `docker-compose.app.yml` runs migrate → api + worker → web on top of the dev infrastructure; `JWT_ACCESS_SECRET` must come from the shell (no default in the file). The production-mode images refuse `LLM_PROVIDER=demo`; for a keyless run set `APP_NODE_ENV=development LLM_PROVIDER=demo`. The logger now falls back to JSON when `pino-pretty` (a dev dependency) is missing, which development mode in an image needs.
  - _Check_ verified locally: all services healthy, and the full Playwright journey (F13-S7) passed against the containers, including evaluation by the separate worker.
  - Sizes: web 384 MB, api/worker 1.05 GB, migrate 3 GB (the build stage with dev tooling; a one-off job). **Follow-up:** about 250 MB of the api image is the Prisma CLI and its tooling, pulled in as a peer of `@prisma/client`; trim it when the registry is chosen.
- **S3 — PR pipeline** (`.github/workflows/ci.yml`, GitHub Actions because `.github` already holds `security.yml`; revisit with S1 if Azure DevOps is chosen). Jobs: **quality** (Prettier check, lint, typecheck, build), **test** (shared + web, then api unit + integration with the F13-S9 coverage gate; Testcontainers uses the runner's Docker; coverage uploaded), **images** (builds every Dockerfile target with the GitHub Actions cache), **e2e** (Postgres/Redis/Mailpit service containers, demo AI, a per-run JWT key generated in the job, Playwright `smoke` on PRs and `full` nightly). pnpm store cached through `actions/setup-node`. No repository secrets. Validated with actionlint; adding the job also brought 46 files to Prettier format so `format:check` passes.
  - **S3 stays open**: its _Check_ needs a real run on GitHub, plus branch protection on `main` that makes these jobs required (a repository setting, not code). Nothing has been pushed yet.
  - Expect the api test job to be the slowest: locally the coverage run takes about 8 minutes (Testcontainers + v8), above F13's 5-minute target, so measure it on the first CI run and split it if needed.
- **S12 (partial)**: the nightly schedule in `ci.yml` already runs the full E2E; the eval part needs `ANTHROPIC_API_KEY` and a budget (F13 §8).
