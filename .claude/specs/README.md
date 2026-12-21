# AI Interviewer — Feature Specs

Single source of truth for **what** we build and **in which order**. Every feature has its own spec;
every spec breaks the feature into small, independently verifiable steps.

## How to use these specs

1. Pick the next spec whose **Dependencies** are all `Done`.
2. Work through its **Implementation Steps** in order — one step ≈ one small PR.
3. Tick a step (`- [x]`) only when its acceptance check passes.
4. When all steps and **Acceptance Criteria** are met, set the spec `Status` to `Done` and update the table below.
5. New feature? Copy [`_template.md`](./_template.md) into the right phase folder.

Status values: `Draft` → `Ready` → `In Progress` → `Done`

## Global assumptions (revisit if they change)

| Topic | Decision |
|---|---|
| Repo | Monorepo — `apps/web` (Next.js), `apps/api` (Express), `packages/shared` |
| Language | TypeScript everywhere |
| Package manager | pnpm workspaces + Turborepo |
| Database | PostgreSQL + Prisma (owned by `apps/api` only) |
| LLM | Claude API via `@anthropic-ai/sdk` (called from backend only) |
| Interview mode (MVP) | **Text-only** chat interview. Voice is a post-MVP spec. |
| Cloud | **Not yet decided** (AWS / Azure). Specs stay provider-agnostic. |
| Secrets | `.env` locally; AWS Secrets Manager / Azure Key Vault in deployed envs |

## Spec index

| ID | Phase | Spec | Depends on | Status |
|---|---|---|---|---|
| F01 | 0 Foundation | [Monorepo setup](./phase-0-foundation/F01-monorepo-setup.md) | — | Done |
| F02 | 0 Foundation | [Backend skeleton (Express)](./phase-0-foundation/F02-backend-skeleton.md) | F01 | Done |
| F03 | 0 Foundation | [Frontend skeleton (Next.js)](./phase-0-foundation/F03-frontend-skeleton.md) | F01 | Done |
| F04 | 1 Core | [Authentication & roles](./phase-1-core/F04-authentication.md) | F02, F03 | Done |
| F05 | 1 Core | [Job / role management](./phase-1-core/F05-job-management.md) | F04 | Done |
| F06 | 1 Core | [Candidate management & invites](./phase-1-core/F06-candidate-management.md) | F05 | Done |
| F07 | 2 AI Engine | [LLM integration layer](./phase-2-ai-engine/F07-llm-integration-layer.md) | F02 | In Progress |
| F08 | 2 AI Engine | [Interview template generation](./phase-2-ai-engine/F08-interview-template-generation.md) | F05, F07 | Done |
| F09 | 2 AI Engine | [Live interview session](./phase-2-ai-engine/F09-live-interview-session.md) | F06, F08 | In Progress |
| F10 | 3 Evaluation | [Answer evaluation & scoring](./phase-3-evaluation/F10-answer-evaluation.md) | F09 | In Progress |
| F11 | 3 Evaluation | [Recruiter dashboard & reports](./phase-3-evaluation/F11-recruiter-dashboard.md) | F10 | Done |
| F12 | 4 Hardening | [Security & data protection](./phase-4-hardening/F12-security-compliance.md) | F04–F11 | In Progress |
| F13 | 4 Hardening | [Testing strategy](./phase-4-hardening/F13-testing-strategy.md) | F01 (runs alongside all) | In Progress |
| F14 | 4 Hardening | [CI/CD & deployment](./phase-4-hardening/F14-ci-cd-deployment.md) | F01, cloud decision | In Progress (S2 done; S3 awaiting first CI run; rest blocked on cloud) |

## Build order (critical path)

```
F01 ─┬─ F02 ─┬─ F04 ── F05 ── F06 ──┐
     │       └─ F07 ────── F08 ─────┴─ F09 ── F10 ── F11 ── F12
     └─ F03 ──┘
F13 runs continuously from F01.   F14 starts once the cloud provider is decided.
```

F07 (LLM layer) can be built in parallel with F04–F06.
