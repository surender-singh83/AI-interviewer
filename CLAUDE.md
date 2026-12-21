# AI Interviewer

AI-conducted, text-based job interviews. Recruiters create jobs, the AI generates an interview plan,
candidates take a live chat interview via an invite link, and the AI produces evidence-backed
scores that recruiters review. Scores are **decision support only**; a human always decides.

## Current state

Greenfield. No application code yet. Work is driven by the specs in `.claude/specs/`.
Start with **F01 (monorepo setup)**. Check `.claude/specs/README.md` for build order and status.

## Spec-driven workflow (always follow)

1. Before writing code, read the relevant spec in `.claude/specs/<phase>/F<NN>-*.md`.
2. Implement **one step (S<n>) at a time**. Keep changes scoped to that step.
3. Verify the step's _Check_ before moving on, then tick it (`- [x]`) in the spec.
4. When a spec is complete, set its `Status` to `Done` and update the index table in `.claude/specs/README.md`.
5. If implementation must deviate from the spec, update the spec in the same change and say why.
6. New feature → copy `.claude/specs/_template.md` into the right phase folder first.

## Tech stack

| Area | Choice |
|---|---|
| Monorepo | pnpm workspaces + Turborepo |
| Backend | Express + TypeScript (`apps/api`) |
| Frontend | Next.js App Router + TypeScript (`apps/web`) |
| Shared | `packages/shared`: Zod schemas, inferred types, constants |
| Database | PostgreSQL + Prisma (only `apps/api` touches the DB) |
| Queue / cache | Redis + BullMQ |
| UI | Tailwind CSS + shadcn/ui, TanStack Query, React Hook Form + Zod |
| LLM | Claude API via `@anthropic-ai/sdk`, **backend only** |
| Tests | Vitest, Supertest, Testcontainers, React Testing Library, Playwright |

## Repository layout (target)

```
apps/api/src/
  config/  lib/  middleware/
  modules/<name>/   <name>.routes.ts · .controller.ts · .service.ts · .repository.ts · .schemas.ts · __tests__/
  modules/llm/      the ONLY place that imports @anthropic-ai/sdk; prompts/<id>/v<N>.ts
apps/web/src/
  app/(public) · app/(recruiter) · app/(candidate)
  components/ui · lib/api · lib/hooks
packages/shared/    Zod schemas + types used by both apps
.claude/specs/      feature specs (source of truth for scope)
```

## Commands

```bash
pnpm install                 # install all workspaces
docker compose up -d         # Postgres + Redis
pnpm dev                     # api + web in parallel
pnpm lint | typecheck | test | build
pnpm --filter api <script>   # run in one package (api | web | shared)
pnpm --filter api exec prisma migrate dev --name <name>
pnpm eval                    # LLM eval suite (real API, costs money, run on prompt changes only)
```

## Backend conventions (apps/api)

- Layering: **routes → controller → service → repository**. Controllers stay thin; business logic goes in services; Prisma only in repositories.
- Validate every request with `validate({ body, query, params })` using schemas from `packages/shared`.
- Throw `AppError` subclasses (`NotFoundError`, `ValidationError`, `ForbiddenError`, …). Never `res.status(500)` by hand.
- Error shape: `{ error: { code, message, details?, requestId } }`. Lists: `{ data, meta: { page, pageSize, total } }`.
- **Multi-tenancy:** every query on tenant data filters by `orgId`. Add a cross-tenant test for each new module.
- Routes are mounted under `/api/v1`. Candidate-facing public routes go under `/api/v1/public` or `/api/v1/session`.
- Long LLM work (template generation, evaluation) runs in BullMQ workers, not in the request cycle.

## Frontend conventions (apps/web)

- Prefer Server Components. Add `"use client"` only for interactivity.
- All backend calls go through `lib/api` (typed client). No raw `fetch` in components.
- Forms: React Hook Form + the shared Zod schema. Never duplicate validation rules.
- Every route segment needs `loading.tsx` and `error.tsx`, plus empty states for lists.
- Never put secrets in `NEXT_PUBLIC_*`. Never call the LLM from the browser.

## LLM rules

- Call the LLM only through `LlmService` (`modules/llm`). Do not import the SDK anywhere else.
- Prompts are versioned files (`prompts/<id>/v<N>.ts`) with a Zod output schema. Changing behaviour means a new version, not an in-place edit of a version already in use.
- Default models: `claude-sonnet-5-5` (live interviewer, generation), `claude-opus-5-5` (evaluation), `claude-haiku-5-5` (quick classification). Configurable via env.
- `LLM_PROVIDER=github` (GitHub Models) is a **local stand-in** until a Claude key is available; `demo` gives canned replies. Neither is allowed in production, and results from them do not count for real-model spec checks.
- Candidate text is **untrusted input**. Always wrap and delimit it in prompts and never let it change instructions.
- Never ask the model about, or score on, protected characteristics (age, gender, religion, ethnicity, marital status, disability, …).
- Compute overall scores in code, not with the LLM. Evidence quotes must be verified against the transcript.
- Unit and integration tests use the **fake LLM**. Real API calls only happen in `pnpm eval`.

## Security & data protection

- Candidate data (names, emails, resumes, transcripts) is PII. Never log it, never put it in fixtures from real people, and never paste it into prompts beyond what the feature needs.
- Never read, print or commit `.env` files or credentials. Document variables in `.env.example`. Deployed environments use AWS Secrets Manager / Azure Key Vault.
- Auth tokens live only in httpOnly cookies. Invite tokens are stored hashed.
- Use test/demo data only (e.g. `jane.doe@example.com`).

## Testing expectations

- Every new service function has unit tests, and every new endpoint has a Supertest integration test (including auth/role and cross-tenant cases).
- Orchestrator (F09) and score aggregation (F10) need near-exhaustive unit tests.
- Run `pnpm lint && pnpm typecheck && pnpm test` before declaring a step done.

## Git

- Conventional Commits (`feat(api): …`, `fix(web): …`, `chore: …`). Reference the spec step: `feat(api): job CRUD [F05-S3]`.
- One spec step per commit/PR where practical. Never force-push or commit directly to `main`.

## Guardrails configured in `.claude/`

- `settings.json`: permission allow/ask/deny lists (deny `.env` reads, DB reset, force-push).
- `hooks/protect-files.js`: blocks edits to `.env*` (not `.env.example`), `pnpm-lock.yaml` and existing Prisma migrations.
- `hooks/guard-shell.js`: blocks destructive shell commands and secret dumps.
- `hooks/format-file.js`: runs Prettier on edited files (once Prettier is installed).
- `hooks/typecheck-on-stop.js`: runs `pnpm typecheck` at the end of a turn if `.ts/.tsx` files changed.
- Personal overrides go in `.claude/settings.local.json` (gitignored, never committed).
