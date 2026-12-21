# F07 — LLM Integration Layer

| Field | Value |
|---|---|
| Status | In Progress |
| Phase | 2 — AI Engine |
| Depends on | F02 |

## 1. Overview
A backend-only module that wraps the Claude API and gives every feature (skill extraction, question
generation, live interviewing, evaluation) one consistent, observable, testable way to call the LLM.

## 2. Goals
- Single `LlmService` — no feature imports the SDK directly.
- Versioned prompt templates stored in the repo, not inline strings.
- Structured outputs validated by Zod; streaming support for live chat.
- Cost/latency tracking per call, per org, per interview.

## 3. Out of scope
- Multi-provider routing (keep an interface so it's possible later), fine-tuning.

## 4. User stories
- As a **developer**, I want to call `llm.generateStructured(promptId, input, schema)` and get typed data.
- As an **admin/operator**, I want to see token usage and cost per org.
- As a **developer**, I want deterministic tests without hitting the real API.

## 5. Design

### 5.1 Structure (`apps/api/src/modules/llm`)
```
llm.service.ts        generateText / generateStructured / stream
llm.client.ts         Anthropic SDK client (retries, timeouts)
llm.github.ts         GitHub Models client (development stand-in, see §8)
llm.providers.ts      picks the provider from LLM_PROVIDER
prompts/<id>/v<N>.ts  system prompt + user template + output schema + model choice
prompt.registry.ts    lookup by id + version
usage.repository.ts   persists LlmCall records
llm.fake.ts           fake implementation for tests
```

### 5.2 Model policy (configurable via env)
| Use case | Default model | Reason |
|---|---|---|
| Live interviewer turns | `claude-sonnet-5-5` | Low latency, strong conversation |
| Question generation | `claude-sonnet-5-5` | Quality/cost balance |
| Final evaluation & report | `claude-opus-5-5` | Highest reasoning quality |
| Lightweight classification (e.g. off-topic detection) | `claude-haiku-5-5` | Cheap & fast |

### 5.3 Data model
- `LlmCall` (id, orgId, feature, promptId, promptVersion, model, inputTokens, outputTokens, cacheReadTokens, latencyMs, status, errorCode, interviewSessionId?, createdAt)

### 5.4 Key rules
- API key only from env / secret manager; never logged.
- Use **prompt caching** for long, stable system prompts (job context, rubric).
- Structured output: tool-use / JSON schema → Zod parse → one automatic repair retry → fail.
- Retries with exponential backoff on 429/5xx; hard timeout per call.
- Candidate-provided text is always wrapped/delimited as **untrusted data** in prompts (prompt-injection defence).
- Do not log full prompts/completions in prod (PII); log ids + token counts.

## 6. Implementation steps
- [ ] **S1 — Client wrapper**: SDK client from config, timeout, retry policy. _Check:_ smoke call in dev script.
- [x] **S2 — Prompt registry**: prompt definition type (id, version, model, system, buildUser(input), outputSchema). _Check:_ unit test resolves prompt by id/version.
- [x] **S3 — `generateText`**. _Check:_ returns text + usage.
- [x] **S4 — `generateStructured`** with Zod validation + repair retry. _Check:_ malformed output triggers repair, then typed result.
- [x] **S5 — `stream`** returning an async iterator of text deltas + final usage. _Check:_ consumed by a test SSE endpoint.
- [ ] **S6 — Prompt caching** for system/context blocks. _Check:_ `cacheReadTokens > 0` on second call.
- [x] **S7 — Usage tracking**: persist `LlmCall`; per-org monthly aggregate query. _Check:_ rows created per call.
- [x] **S8 — Fake LLM** for tests (scripted responses by promptId). _Check:_ used in F08/F09 tests.
- [x] **S9 — Guardrail helpers**: untrusted-input wrapper, output length caps, refusal/stop-reason handling. _Check:_ unit tests.
- [x] **S10 — Per-org budget limit** (soft warning + hard cap). _Check:_ over-cap org gets clear error.
- [x] **S11 — Job skill extraction (moved from F05-S10)**: `POST /api/v1/jobs/:id/extract-skills` — first real prompt (`prompts/extract-skills/v1.ts`, Zod output schema) suggests skills from the job description; the F05 Skills wizard step shows the suggestions for the recruiter to accept/edit (never auto-saved). _Check:_ suggested skills shown, recruiter can accept/edit; fake LLM in tests.

## 7. Acceptance criteria
- [x] No module other than `llm` imports `@anthropic-ai/sdk`.
- [x] Every LLM call is recorded with tokens, latency and status.
- [x] Test suite runs fully offline using the fake.

## 8. Implementation notes (deviations and decisions)
- **S1 and S6 are built but not ticked**: their checks need the real API. The client is tested
  offline against a local stand-in for the Messages API (request mapping incl. `cache_control` and
  the forced tool, usage mapping, streaming, retries, error mapping). To finish both checks, add
  `ANTHROPIC_API_KEY` to `apps/api/.env` and run `pnpm --filter api llm:smoke` (a few cents): it makes
  a text call, the same call again (expects `cacheReadTokens > 0`), and a real `extract-skills` call.
- **No key configured** → the API still starts (warning logged) and AI endpoints answer 503
  "AI features are not configured on this server."
- **Provider seam**: `LlmProvider` (`llm.types.ts`) with two implementations: `llm.client.ts` (the only
  file importing `@anthropic-ai/sdk`, enforced by a test) and `llm.fake.ts` (scripted replies by
  promptId, records every request). `LlmService` holds all logic, so tests exercise it fully offline.
- **Retries/timeouts** use the SDK's built-in exponential backoff (`LLM_MAX_RETRIES`, default 2) and
  per-attempt timeout (`LLM_TIMEOUT_MS`, default 60 s). Models per role come from `LLM_MODEL_*`.
- **Structured output** = forced tool call whose input schema is generated from the prompt's Zod
  schema (`z.toJSONSchema`); on a validation failure the issues go back once as an error
  `tool_result` (repair), then the call fails with a 503 "unusable answer".
- **Streaming** yields `{type:'text'}` chunks and a final `{type:'done', usage}`; `lib/sse.ts` writes any
  async iterable as Server-Sent Events (F09 will use it). Early disconnects are recorded as `aborted`.
- **Prompt caching**: the system prompt and the optional per-input context block are sent with
  `cache_control: ephemeral`. Caching only applies above the model's minimum prefix length.
- **Budget (S10) is in tokens, not money**: `LLM_ORG_MONTHLY_TOKEN_BUDGET` (input + output tokens per
  org per calendar month, UTC; 0 = unlimited) with a one-time warning log at `LLM_BUDGET_WARN_RATIO`.
  Over the cap → 402 `LLM_BUDGET_EXCEEDED` before any model call. Prices change and are not in code.
- **Usage report**: `GET /api/v1/llm/usage?month=YYYY-MM` (ADMIN) → per feature/model/status totals and
  the budget status. No UI yet (F11 dashboard can show it).
- **Refusals** (`stop_reason: refusal`) → 422 `LLM_REFUSED`, recorded as an ERROR call.
- **S8**: the fake is used by all F07 and skill-suggestion tests (`ctx.llm` in integration tests);
  F08/F09 will script it the same way.
- **S11**: `POST /api/v1/jobs/:id/extract-skills` runs synchronously (one short call, a few seconds),
  not in BullMQ. It needs a description and a non-archived job, drops suggestions that repeat an
  existing skill, and saves nothing; the wizard's Skills step lists suggestions (with a reason each)
  for the recruiter to pick, then they are saved with the step. Prompt: `prompts/extract-skills/v1.ts`.
- **Tooling**: `@anthropic-ai/sdk@1` brings an `@opentelemetry/api` peer; it is also a root dev
  dependency so the workspace keeps a single Vitest instance.

- **Extended in F08-S3**: `generateStructured` takes an optional `check(data) → problems[]` for
  input-dependent rules (problems join the single repair turn) and returns `llmCallId`; `LlmCall`
  ids are now assigned by LlmService so features can link to the call that produced their data.
- **Demo provider (added during F08, user request)**: `LLM_PROVIDER=demo` swaps in
  `llm.demo.ts`, which answers known prompts with canned, offline replies built from the rendered
  prompt (a generic one-question-per-skill interview plan, sample skills) after ~1.5 s, so the app
  can be clicked through locally without `ANTHROPIC_API_KEY`. Prompts without a demo answer fail
  as `not_configured` (503 / `AI_UNAVAILABLE`). `loadConfig` refuses it when
  `NODE_ENV=production`; tests keep using the scripted fake. Each new prompt should add a demo
  answer in `llm.demo.ts`.
- **GitHub Models provider (added 2026-12-21, user request: no Claude API key yet)**:
  `LLM_PROVIDER=github` swaps in `llm.github.ts`, which calls GitHub Models' OpenAI-style chat
  completions API over plain `fetch` (no new dependency) with `GITHUB_MODELS_TOKEN` (a token with
  the Models read permission). It maps system blocks to one system message, the forced tool to a
  forced function call, repair turns to `tool_calls` / `tool` messages, and streams with usage.
  It retries 429 / 5xx / network errors with backoff, but not when `retry-after` exceeds 60 s
  (free-tier daily limits). Cache flags are ignored; automatic cache hits are still reported as
  `cacheReadTokens`. `LLM_MODEL_*` are now optional and default per provider (`defaultLlmModels`:
  `openai/gpt-4.1`, `openai/gpt-4.1-mini` for classification on GitHub). The provider is picked in
  one place (`llm.providers.ts`), used by the server, `llm:smoke` and `pnpm eval`; eval
  baselines from GitHub go to `evals/baselines/github/` so they never mix with Claude's.
  `loadConfig` refuses it in production. **It is a stand-in**: results from it do not tick
  S1 / S6 here or the real-model checks of F08, F09-S15 and F10-S9–S11, because those are about
  the Claude models and prompts tuned for them.

## 9. Open questions
- Monthly LLM budget per org / plan tier?
- Data residency requirement (direct Anthropic API vs AWS Bedrock vs Google Vertex)? Affects F14.
