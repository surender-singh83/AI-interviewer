# F08 — Interview Template Generation

| Field | Value |
|---|---|
| Status | Done |
| Phase | 2 — AI Engine |
| Depends on | F05, F07 |

## 1. Overview
For each job, the AI generates an **interview template**: an ordered plan of topics and seed
questions mapped to the job's skills, plus a scoring rubric. Recruiters review, edit and approve it
before any candidate is interviewed.

## 2. Goals
- High-quality, skill-mapped question plan generated from JD + skills + settings.
- Rubric per skill (what a 1 / 3 / 5 answer looks like) used later by F10.
- Human-in-the-loop: recruiter edits and approves; templates are versioned.

## 3. Out of scope
- Coding exercises / live code execution, question bank marketplace.

## 4. User stories
- As a **recruiter**, I want an interview plan generated in one click from my job.
- As a **recruiter**, I want to edit, reorder, add or remove questions and regenerate a single one.
- As a **recruiter**, I want to approve a version so all candidates for a job get a consistent interview.

## 5. Design

### 5.1 Data model
- `InterviewTemplate` (id, jobId, version, status: `DRAFT | APPROVED | SUPERSEDED`, generatedByLlmCallId, approvedById, approvedAt)
- `TemplateSection` (id, templateId, order, skillId?, title, timeBudgetMinutes)
- `TemplateQuestion` (id, sectionId, order, text, intent, difficulty, expectedSignals[], followUpHints[], isAiGenerated, editedByUser)
- `RubricCriterion` (id, templateId, skillId, description, level1, level3, level5, weight)

### 5.2 API endpoints
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/v1/jobs/:jobId/templates/generate` | RECRUITER+ | Generate new draft (async) |
| GET | `/api/v1/jobs/:jobId/templates` | user | List versions |
| GET | `/api/v1/templates/:id` | user | Full template |
| PATCH | `/api/v1/templates/:id` | RECRUITER+ | Edit sections/questions/rubric (draft only) |
| POST | `/api/v1/templates/:id/questions/:qid/regenerate` | RECRUITER+ | Regenerate one question |
| POST | `/api/v1/templates/:id/approve` | RECRUITER+ | Approve; supersede previous |
| POST | `/api/v1/templates/:id/drafts` | RECRUITER+ | New draft version copied from this one (added in S7) |
| GET | `/api/v1/templates/:id/status` | user | Generation status for polling (added in S4) |

### 5.3 Frontend
- Job detail → **Template** tab: version selector, sections with drag-and-drop questions, inline edit, per-question "regenerate", rubric editor, "Approve" button.
- Generation progress state (skeleton + polling or SSE).

### 5.4 Prompting approach
- Prompt `interview-plan/v1`: inputs = job title, seniority, JD text, weighted skills, duration, max questions → output = sections, questions, rubric (Zod schema).
- Time budget per section must sum ≤ interview duration; must-have skills always covered.
- Questions must not touch protected characteristics (age, religion, marital status, etc.) — validated by a post-check prompt or rule list.

### 5.5 Key rules
- Approved templates are immutable; editing creates a new draft version.
- Invites (F06) can only be sent when the job has an `APPROVED` template.

## 6. Implementation steps
- [x] **S1 — Schema** for templates, sections, questions, rubric. _Check:_ migration applies.
- [x] **S2 — Prompt `interview-plan/v1`** + output schema + fixture-based tests with fake LLM. _Check:_ unit tests.
- [x] **S3 — Generation service**: build input, call LLM, validate business rules (time budget, must-have coverage), persist as draft. _Check:_ integration test with fake LLM.
- [x] **S4 — Async execution** via job queue (BullMQ) + status endpoint. _Check:_ API returns 202, status becomes `DRAFT` when done.
- [x] **S5 — Bias / compliance check** on generated questions. _Check:_ seeded biased question is flagged.
- [x] **S6 — Edit API** (draft only) + single question regeneration. _Check:_ editing approved template → 409.
- [x] **S7 — Approve & versioning**. _Check:_ previous approved becomes `SUPERSEDED`.
- [x] **S8 — Template tab UI**: view + generate + progress. _Check:_ generate from browser.
- [x] **S9 — Editor UI**: inline edit, reorder, add/remove, regenerate one. _Check:_ changes persist.
- [x] **S10 — Rubric editor UI** + approve flow. _Check:_ approved template locks editing.
- [x] **S11 — Gate invites on approved template** (update F06). _Check:_ invite blocked without approval.

## 7. Acceptance criteria
- [ ] Generated template covers all must-have skills and fits the duration.
- [x] Recruiter can edit and approve; approved versions are immutable.
- [ ] Prompt has fixture tests; real-API quality reviewed on ≥ 5 sample JDs.

## 8. Open questions
- Should candidates' resumes personalise seed questions here, or only during the live session (F09)? Current assumption: live session only.

## 9. Implementation notes (deviations and decisions)
- **S1 — extra statuses `GENERATING` and `FAILED`** (plus `errorCode`): S4 generates asynchronously and
  needs a row to poll before the draft exists. New rows start as `GENERATING`, then become `DRAFT` or
  `FAILED`. Added now so S4 needs no further migration.
- **S1 — skill snapshots**: F05 replaces a job's skills wholesale (delete + recreate), so a FK alone
  would drop the link on every skill edit. `TemplateSection.skillName` and `RubricCriterion.skillName`
  / `weight` are copied at generation time; `skillId` is nullable (`SET NULL`) and only a convenience
  pointer. Approved templates therefore stay intact when the job's skills change.
- **S1 — tenancy and audit**: `InterviewTemplate` carries `orgId` (CLAUDE.md multi-tenancy) and
  `createdById`; versions are unique per job (`@@unique([jobId, version])`).
- **S2 — skill keys**: the prompt refers to skills by short keys (`S1`, `S2`, …) assigned by the
  caller, not by database id or name; S3 maps them back to `skillId` / `skillName`. The model can
  therefore only point at skills that exist, and the output schema rejects any other key format.
- **S2 — what the schema checks vs. S3**: the output schema enforces shapes and limits (≤ 12
  sections, 1–10 questions per section, 1–6 expected signals, ≤ 4 follow-up hints, one rubric
  criterion per skill); failures go back to the model once for repair (F07-S4). Rules that depend
  on the input — unknown keys, section times ≤ duration, total questions ≤ `maxQuestions`, every
  must-have skill covered — are validated by the generation service in S3.
- **S2 — rubric weight is not generated**: `RubricCriterion.weight` is copied from the job skill in
  code (CLAUDE.md: scores computed in code, not by the LLM).
- **S2 — fixtures**: `modules/llm/__tests__/fixtures/interview-plan.ts` (demo job, valid plan,
  malformed plan) is reused by S3 to script the fake LLM. Real-API quality review on ≥ 5 sample JDs
  (acceptance criterion) waits for an `ANTHROPIC_API_KEY` and the F13-S8 eval harness.
- **S3 — rules run inside the repair loop**: `LlmService.generateStructured` gained an optional
  `check(data) → problems[]` (F07 extension). `templates.plan.ts#checkPlan` validates unknown skill
  keys, time budget ≤ duration, questions ≤ `maxQuestions`, a section per must-have skill, a rubric
  criterion per covered skill, and no follow-up hints when follow-ups are off. Problems go back to
  the model in the same single repair turn as schema errors; if they remain, nothing is stored and
  the call fails with 503 "unusable answer" (S4 turns this into status `FAILED`).
- **S3 — LLM call link**: LlmService now assigns each `LlmCall` id itself and returns `llmCallId`
  from structured calls (the call whose answer was accepted), stored as `generatedByLlmCallId`. If
  recording the call failed, the link is left null rather than failing the generation.
- **S3 — preconditions**: job must exist in the caller's org (404 otherwise), not be ARCHIVED (409)
  and have ≥ 1 skill (409). The description may be empty. Missing interview settings fall back to
  `DEFAULT_INTERVIEW_SETTINGS`.
- **S3 — versions**: next version = max + 1 per job inside a transaction, retried on the unique
  `(jobId, version)` conflict so concurrent generations get 1, 2, 3 ….
- **S3 — rubric pruning**: criteria for skills the plan never asks about are dropped (they would
  never be scored); optional low-weight skills may be left out of the plan entirely.
- **S3 — no endpoint yet**: the service is called directly by its integration test; S4 adds
  `POST /jobs/:jobId/templates/generate` (202) with the BullMQ worker and wires it into the app.
- **S4 — flow**: `POST /api/v1/jobs/:jobId/templates/generate` (ADMIN/RECRUITER) checks the job,
  reserves the next version as `GENERATING`, enqueues `{ orgId, templateId }` on the BullMQ queue
  `template-generation` and answers **202** with the template status and a `Location` header.
  The worker runs `TemplatesService.runGeneration`: GENERATING → `DRAFT`, or → `FAILED` with an
  `errorCode` (`AI_UNUSABLE_ANSWER`, `AI_UNAVAILABLE`, `AI_BUDGET_EXCEEDED`, `AI_REFUSED`,
  `JOB_NOT_READY`, `INTERNAL`; shared `TEMPLATE_ERROR_CODES`). Poll
  `GET /api/v1/templates/:id/status` (any signed-in role). Jobs carry ids only, never content.
- **S4 — one at a time per job**: a second generate while one is `GENERATING` → 409. A generation
  still GENERATING after 15 min (`STALE_GENERATION_MS`, e.g. worker crash) is marked FAILED
  (`INTERNAL`) and no longer blocks. If enqueueing fails, the reserved row is marked FAILED at once.
- **S4 — idempotent worker**: BullMQ jobId = templateId, `attempts: 1` (the LLM client already
  retries transient errors). State changes only apply while the row is still GENERATING, so a
  re-delivered job is a no-op.
- **S4 — where workers run**: in the API process (`WORKERS_ENABLED=true`, concurrency
  `TEMPLATE_WORKER_CONCURRENCY`, default 2); a separate worker process is a deployment choice for
  F14. Shutdown closes the worker before Prisma so in-flight jobs can finish.
- **S4 — tests**: integration tests use an in-memory queue (`ctx.templateQueue`,
  `ctx.runQueuedJobs()`); one test runs the real BullMQ queue + worker against the Testcontainers
  Redis to prove 202 → DRAFT. `LlmUnusableAnswerError` (subclass of `LlmUnavailableError`, still
  503) distinguishes an unusable answer from an outage.
- **S4 — dependency**: `bullmq@6` (uses the existing `ioredis` as its peer). Its optional native
  `msgpackr-extract` build script is not approved; the pure-JS fallback is used.
- **S5 — two layers**: a deterministic rule list (`templates.compliance.ts#ruleFlags`, regexes per
  protected characteristic over text, intent, expected signals and follow-up hints) plus the AI
  review prompt `question-compliance/v1` (classification model, temperature 0, questions keyed
  `Q1…` and wrapped as untrusted input). Both always run; flags are merged, deduped per
  source + category.
- **S5 — flags, not rejection**: flags (`ComplianceFlag { category, source: RULE | AI, reason }`,
  shared schema) are stored on `TemplateQuestion.complianceFlags` (JSON, default `[]`, migration
  `f08_compliance_flags`) for the recruiter to resolve in the editor (S9). Generation still ends
  in `DRAFT`; an `OTHER` category covers indirect bias that fits no named characteristic.
- **S5 — fail closed**: the review runs before the draft is stored. Unknown question keys go to the
  repair turn; if the review is unavailable or unusable, the template becomes `FAILED` so no
  unchecked draft is ever stored.
- **S6 — read endpoints**: `GET /jobs/:jobId/templates` (versions newest first, with section and
  question counts) and `GET /templates/:id` (full plan) were in the endpoint table but in no step;
  they are added here because the edit endpoints return the same `Template` shape. Any signed-in
  role can read.
- **S6 — edit = replace in order**: `PATCH /templates/:id` takes `sections` and/or `rubric`; each
  list sent replaces that part in the order given (reorder = new order, remove = leave out).
  Existing sections, questions and criteria are referenced by `id` and keep it (a question may
  move between sections); items without an id are new. Unknown ids or skills → 400 with paths.
  Section `skillId`: omitted keeps the skill snapshot (important because F05 re-creates job skills
  on every save), `null` makes a general section, a uuid must be a current job skill. Rubric
  weight is editable by the recruiter (still 1–5, never from the LLM). Limits live in shared
  (`TEMPLATE_MAX_*`).
- **S6 — flags on edits**: a question whose wording changed (text, intent, signals or hints) is
  marked `editedByUser` and gets the S5 review again (rule list + AI, only the changed questions,
  one call); a difficulty-only change keeps its flags. New questions are `isAiGenerated: false`.
  Fail closed as in S5: if the review is unavailable the edit returns 503 and nothing is stored.
- **S6 — regenerate one question**: synchronous (one short call, like F07-S11), new prompt
  `question-regenerate/v1` (generation model) with an optional recruiter wish (`instruction`,
  ≤ 300 chars, wrapped as untrusted, may steer topic/angle/difficulty only). The repair check
  rejects repeating the current or another question, and hints when follow-ups are off. The new
  question keeps its id and position, is reviewed like any other, and is marked
  `isAiGenerated: true, editedByUser: false`. Demo answer added to `llm.demo.ts`.
- **S6 — body limit**: `/api/v1/templates` has its own JSON parser with a 512 KB limit
  (`TEMPLATE_BODY_LIMIT`): an edit sends the whole plan, which can approach the API-wide 100 KB.
- **S6 — concurrency**: writes re-check `status = DRAFT` inside the transaction; if the template
  was approved meanwhile → 409 "changed by someone else". There is no optimistic locking between
  two recruiters editing the same draft (last write wins); revisit if it becomes a problem.
- **S6/S7 — editable only as DRAFT**: GENERATING, FAILED, APPROVED and SUPERSEDED versions answer
  409 to edit, regenerate and approve, with a status-specific message. Drafts of ARCHIVED jobs →
  409.
- **S7 — approval checks** (`templates.edit.ts#approvalProblems`, against the job's _current_
  settings and skills): at least one section and a question in each, section times ≤ duration,
  questions ≤ `maxQuestions`, no follow-up hints when follow-ups are off, a rubric criterion for
  every skill section, every must-have skill has a section (matched by name, since skill rows are
  re-created on edit). Failing → 409 with `details.problems`.
- **S7 — compliance acknowledgement**: flags prompt human review; they are not a hard block. If
  any question still has flags, approval answers 409 `details.flaggedQuestions` unless the body
  says `acknowledgeComplianceFlags: true`; the S10 UI shows that as a confirmation step.
- **S7 — supersede**: one transaction locks the job row (`SELECT … FOR UPDATE`), marks the previous
  APPROVED version SUPERSEDED and approves the draft (`approvedById`, `approvedAt`), so a job never
  has two APPROVED versions. No partial unique index: Prisma's schema cannot express one and
  `migrate dev` would try to drop it.
- **S7 — new draft from a version**: rule 5.5 ("editing creates a new draft version") is
  `POST /templates/:id/drafts` → 201 with a copy (next version number, flags kept) of any
  DRAFT/APPROVED/SUPERSEDED version. The approved one stays in use until the new draft is
  approved.
- **S8 — Template tab** (`components/templates/template-tab.tsx`, `template-view.tsx`): version
  picker (opens on a generation in progress, else the newest draft, else the approved version),
  status badge, "Generate interview plan" / "Generate new version" (ADMIN/RECRUITER only; disabled
  with the reason for archived jobs, jobs without skills, or while one is generating). Progress is
  **polling, not SSE**: the version list refetches every 2 s while any version is GENERATING
  (`useTemplates`), with a skeleton card and a toast when the plan is ready or failed. FAILED
  versions show a recruiter-facing message per `errorCode`. The read-only plan shows planned time /
  questions against the job settings, compliance flags per question (with the reason), intent /
  expected signals / follow-up hints in a collapsible, and the rubric table. Editing is S9/S10.
  Client: `lib/api/templates.ts`, hooks `lib/hooks/use-templates.ts`, labels and helpers
  `lib/templates/labels.ts` (unit-tested). Component tests wait for F13-S5 (RTL + MSW). Verified
  in headless Edge against the dev servers (demo LLM): empty state → generate → progress → plan →
  second version.
- **S9 — editor = save per action, no drag-and-drop**: each action (edit / add / remove / move a
  question, edit / add / remove / move a section, regenerate one) saves at once with
  `PATCH /templates/:id { sections }` built from the current plan (`lib/templates/edit.ts`, pure and
  unit-tested), so there is no unsaved state to lose and the S6 review runs right away (a toast warns
  when the save added a compliance flag). Reordering uses "Move up / Move down / Move to section"
  menu items instead of drag-and-drop (§5.3): keyboard and screen-reader friendly, and no new
  dependency. Questions are edited in a dialog (React Hook Form, `lib/templates/forms.ts` wraps the
  shared `templateQuestionInputSchema` / `templateSectionInputSchema`; expected signals and
  follow-up hints are one per line). Removing a section's last question removes the section (the API
  needs ≥ 1 question per section); "Add section" therefore asks for the first question too and picks a
  job skill or "General". Editing is offered only for DRAFT versions of non-archived jobs to
  ADMIN/RECRUITER. The rubric is not touched by these edits (S10). Shared: friendlier messages on
  `timeBudgetMinutes` (same limits). Verified in headless Edge: edit, add, move, regenerate with an
  instruction, edit section, add a section with an age question (flagged), remove, inline validation;
  after a reload the page matches `GET /templates/:id`.
- **S10 — rubric editor**: each criterion has Edit / Remove in the rubric table (dialog with what is
  assessed, weight 1–5, and the weak / adequate / strong descriptions; `criterionFormSchema` wraps
  the shared `rubricCriterionInputSchema`). "Add criterion" offers only job skills the rubric does
  not score yet (matched by name, as in S7). Saves send `PATCH { rubric }` only, so no compliance
  review runs. Removing a criterion whose skill still has questions is allowed but blocks approval.
- **S10 — approve flow**: "Approve" (DRAFT, ADMIN/RECRUITER, job not archived) opens a confirmation
  naming the version it replaces. The API stays the judge: a 409 with `details.problems` is listed
  in the dialog ("Fix these first"), and flagged questions need a ticked acknowledgement
  (`acknowledgeComplianceFlags`) before the button enables. No client-side copy of
  `approvalProblems`, so the rules cannot drift.
- **S10 — locked versions**: APPROVED and SUPERSEDED versions render without any edit controls,
  with a lock note; APPROVED (and SUPERSEDED) offer "Edit as new draft" (`POST /templates/:id/drafts`),
  which opens the copy. Verified in headless Edge: edit a criterion, remove one → approval lists the
  missing criterion, add it back, add an age question → approve needs the acknowledgement, approve →
  no edit controls and `PATCH` answers 409 "Approved templates are locked", new draft v2 → approve →
  picker shows "v2 · Approved | v1 · Superseded".

- **S11 — invite gate**: `POST /applications/:id/invite` (send and resend) answers 409
  `details.reason = TEMPLATE_NOT_APPROVED` unless the job has an APPROVED template version. Checked
  after "job must be OPEN" and before the application-status check. The lookup is tenant-scoped, so a
  template row owned by another org never counts. Only new invites are blocked: invites already sent
  stay valid when a newer draft exists, because the previous APPROVED version stays in use until a
  draft is approved (S7). The Candidates tab disables "Send invite(s)" and links to the Template tab
  when no version is approved. Test factory `createTemplate` added (F13-S3).
- **Acceptance (real-API review)**: the F13-S8 `interview-plan` eval suite covers 7 made-up jobs. To
  close the two open criteria: add `ANTHROPIC_API_KEY`, run `pnpm eval -- --suite interview-plan`,
  review the plans in the markdown report, then save it with `--update-baseline`.
