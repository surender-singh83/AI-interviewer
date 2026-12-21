# F13 — Testing Strategy

| Field | Value |
|---|---|
| Status | In Progress |
| Phase | 4 — Hardening (but **starts in Phase 0** and runs alongside every feature) |
| Depends on | F01 |

## 1. Overview
Defines test layers, tooling, conventions and quality gates for the monorepo, including special
handling for LLM-dependent behaviour (offline fakes + periodic real-model evals).

## 2. Goals
- Fast, offline, deterministic test suite for every PR.
- Confidence in critical flows via E2E tests.
- Measurable AI quality via eval suites (separate from unit tests).

## 3. Out of scope
- Load testing at production scale (basic smoke load test only).

## 4. User stories
- As a **developer**, I want `pnpm test` to run in < 2 minutes without network.
- As a **team lead**, I want PRs blocked if tests or coverage gates fail.
- As a **product owner**, I want to know whether a prompt change made interviews better or worse.

## 5. Design

### 5.1 Test layers
| Layer | Tool | Scope | Runs |
|---|---|---|---|
| Unit | Vitest | Pure logic (orchestrator, aggregation, utils, schemas) | Every PR |
| API integration | Vitest + Supertest + Testcontainers Postgres | Routes → DB, with fake LLM | Every PR |
| Component | Vitest + React Testing Library | UI components, forms | Every PR |
| E2E | Playwright | Signup → job → template → invite → interview → report (fake LLM) | Every PR (smoke), nightly (full) |
| LLM evals | Custom script (`pnpm eval`) | Real model: question quality, interviewer behaviour, scoring agreement, injection resistance | Nightly + on prompt change |
| Smoke load | k6 | Concurrent interview sessions | Before release |

### 5.2 Conventions
- Tests live beside code in `__tests__/`; E2E in `apps/web/e2e`; evals in `apps/api/evals`.
- Test data via factories (`packages/shared/test-factories` or per-app).
- Fake LLM (F07) is the default; real API only in `pnpm eval`.
- Coverage gate: 80% lines on `apps/api/src/modules/**` services; orchestrator & aggregation 95%.

## 6. Implementation steps
- [x] **S1 — Vitest workspace config** for all packages. _Check:_ `pnpm test` runs all.
- [x] **S2 — Testcontainers Postgres** helper with per-suite schema reset. _Check:_ integration tests isolated.
- [x] **S3 — Factories** for Org, User, Job, Candidate, Template, Session. _Check:_ used by ≥ 3 suites.
- [x] **S4 — Auth test helpers** (logged-in agent per role, candidate session). _Check:_ used across API tests.
- [x] **S5 — RTL setup** + MSW for mocking API in component tests. _Check:_ sample form test.
- [x] **S6 — Playwright setup** with seeded env + fake LLM mode flag. _Check:_ smoke E2E passes locally.
- [ ] **S7 — Full happy-path E2E** (recruiter + candidate flows). _Check:_ green in CI.
- [x] **S8 — LLM eval harness**: datasets, runners, scoring, report output (markdown/JSON) with comparison to last baseline. _Check:_ `pnpm eval` produces report.
- [x] **S9 — Coverage gates** in CI. _Check:_ PR under threshold fails.
- [x] **S10 — k6 smoke load test** for 50 concurrent sessions (fake LLM). _Check:_ p95 targets documented.

## 7. Acceptance criteria
- [ ] PR suite offline, deterministic, < 5 min in CI.
- [x] Critical user journey covered by E2E.
- [ ] Prompt changes produce an eval report compared to baseline.

## 8. Open questions
- Budget for nightly real-model eval runs?

## 9. Implementation notes
- **S1**: Vitest 5 (+ Vite 8 peer). Each package has `vitest.config.ts` spreading the shared preset `@aiinterviewer/config/vitest/node`; `pnpm test` runs per-package suites through Turborepo; the root `vitest.config.ts` (`test.projects`) runs everything in one process for IDEs. Tests live in `__tests__/` beside code. `apps/web` gets its test setup in S5.
- **S2 (with F04)**: Vitest project `api-int` in `apps/api/vitest.config.ts` runs `*.int.test.ts`. Global setup starts `postgres:16-alpine` + `redis:7-alpine` (same majors as compose) once per run and applies migrations to a template DB; `setupIntegration()` (`src/test/integration/setup.ts`) clones it per test file (`CREATE DATABASE … TEMPLATE`), gives each worker its own Redis logical DB, truncates all tables + `FLUSHDB` before every test, and wires the real app with an in-memory mailer. Offline unit tests stay in project `api`. `pnpm test` needs Docker.
- **S3**: _done_ — used by 3–18 suites each; the Session factory came with F09 (`createInterviewSession`, reached through the report/evaluation helpers used by 8 suites). Earlier note: `apps/api/src/test/factories.ts` has Org, User, `createOrgWithTeam` (one user per role) and `createJob` (F05), used by 5 suites. `createCandidate` and `createApplication` came with F06, `createTemplate` with F08-S11; the Session factory arrives with F09 — step stays open until then.
- **S4**: _done_ — the candidate-session helper (`consentedCandidate`) is used by 10 suites. Earlier note (with F04): `apps/api/src/test/auth-helpers.ts` — `loginAgent(app, email)` (cookie-keeping Supertest agent) plus `Set-Cookie` helpers; used by the auth, org and password-reset suites. The candidate-session helper arrives with F06/F09 — step stays open until then.
- **S8 — eval harness** (`apps/api/evals/`, run with `pnpm eval`):
  - `lib/runner.ts` runs a suite's cases one by one through the real `LlmService` (usage recorder is a no-op, nothing touches the DB) and counts tokens per case, repair turns included. A case that throws is recorded as errored and the run continues; the implicit `completed` check counts errors as failures so they cannot hide a regression.
  - `lib/report.ts` summarises pass rates per check and means per metric, compares with `evals/baselines/<suite>.json` (any check whose pass rate dropped is a regression, exit code 1) and renders markdown with a per-case table plus every generated output for human review. JSON + markdown go to `evals/reports/<suite>/` (gitignored).
  - Flags: `--suite <id>`, `--case <text>` (partial run, never compared or saved as baseline), `--fake` (offline dry run with each suite's scripted replies; cannot become a baseline), `--update-baseline` (save after review).
  - Only the `LLM_*` and `ANTHROPIC_API_KEY` variables are read (`envSchema.pick`), so the eval does not need database, auth or email settings.
  - First suite: `interview-plan` (7 made-up jobs, incl. tight budget, empty description and an injection/bias-bait description). It chains `interview-plan` → `question-compliance` with the production helpers (`checkPlan`, `toTemplateContent`, `complianceFlagsFor`) and checks first-try validity, business rules, must-have coverage, duration, question cap, follow-up setting, compliance flags and duplicate questions. F09/F10 add their suites to `evals/suites/index.ts`.
  - Harness tests (`evals/__tests__`, fake LLM) run in the offline `api` Vitest project. The **first real run and baseline** still need an `ANTHROPIC_API_KEY`.
- **S5 — component tests**: Vitest project `web-dom` (jsdom, `src/**/__tests__/**/*.test.tsx`, setup `src/test/setup-dom.ts`) with React Testing Library, user-event and jest-dom; the node project `web` keeps running `*.test.ts`. MSW 3 (`src/test/msw.ts`) mocks the API at `http://api.test` and fails any unmocked request (`onUnhandledFrame: 'error'`, the MSW 3 name). `renderWithProviders` (`src/test/render.tsx`) wraps TanStack Query. Sample: `components/auth/__tests__/login-form.test.tsx` (validation, success redirect, API error).
- **S6/S7 — Playwright** (`apps/web/playwright.config.ts`, specs in `apps/web/e2e`): projects `smoke` (tagged `@smoke`, every PR) and `full` (nightly). `webServer` starts the API with `LLM_PROVIDER=demo` and the web app (`next dev` locally, `next start` in CI), reusing servers already running. Each run signs up a fresh demo organisation (example.com addresses), so no seed is needed; invite links are read from Mailpit. Locally set `E2E_BROWSER_CHANNEL=msedge` (or `chrome`) to use an installed browser; CI installs Chromium. Commands: `pnpm e2e`, `pnpm e2e:smoke`.
  - Smoke: sign-up → dashboard, public privacy notice, security headers including the nonce CSP, and no CSP violations in the console.
  - Happy path: sign-up → job wizard → generate + approve plan → open job → add candidate → send invite → emailed link → consent → full chat interview → worker evaluation → report with scores → Advance decision.
  - Verified locally (2026-12-16) against the dev servers, the production web build, and the Docker images from F14-S2 (separate worker). **S7 stays open** until it is green in CI: no pipeline run yet (nothing pushed).
- **S9 — coverage gate**: `@vitest/coverage-v8` in `apps/api/vitest.config.ts` over both projects; `pnpm --filter api test:coverage` (Turborepo task `test:coverage`), run by `.github/workflows/ci.yml` on every PR. Thresholds **per file**: 80 % lines for every `modules/**/*.service.ts`, 95 % for `session.orchestrator.ts` and `evaluation.aggregate.ts`. Baseline: 94.3 % lines overall, orchestrator and aggregation 100 %, lowest service 88.9 %. Writing the gate exposed `candidates.service.ts` at 78 % with no unit test; `candidates.service.test.ts` (9 tests) brings it to 98 %. _Check_ verified locally: a run below a threshold exits non-zero (e.g. the candidates suite alone fails the service gates).
- **S10 — k6 smoke load**: `load/` (`prepare.mjs` invites N demo candidates via the API + Mailpit; `interview-sessions.js` runs N full interviews at once; `run.sh` runs k6 in Docker). p95 targets and the 2026-12-16 baseline are in `load/README.md` (50/50 interviews completed, 0 failed requests). Two API settings came out of it: `LLM_DEMO_DELAY_MS` (demo latency, 0 for load tests) and `DATABASE_POOL_MAX` (pg pool per process; the default 10 queued requests under 50 concurrent interviews).
