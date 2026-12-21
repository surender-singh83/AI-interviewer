# F10 — Answer Evaluation & Scoring

| Field | Value |
|---|---|
| Status | In Progress |
| Phase | 3 — Evaluation |
| Depends on | F09 |

## 1. Overview
After an interview completes, an asynchronous pipeline scores the candidate against the template's
rubric, with evidence quoted from the transcript, and produces an overall recommendation.
Scores are **decision support** for humans, never an automatic rejection.

## 2. Goals
- Per-skill scores (1–5) grounded in transcript evidence.
- Overall weighted score, strengths, gaps, and a recommendation (`STRONG_YES | YES | MAYBE | NO`).
- Consistency: same transcript → similar scores (measured).
- Recruiters can override scores with a reason (audited).

## 3. Out of scope
- Automated rejection emails, cross-candidate ranking models, video/voice analysis.

## 4. User stories
- As a **recruiter**, I want a clear score per skill with quotes that justify it.
- As a **recruiter**, I want to adjust a score when I disagree and record why.
- As a **hiring manager**, I want a short summary and recommendation for quick decisions.

## 5. Design

### 5.1 Data model
- `Evaluation` (id, sessionId, status: `PENDING | RUNNING | COMPLETED | FAILED`, overallScore, recommendation, summary, strengths[], concerns[], modelVersion, promptVersion, createdAt)
- `SkillScore` (id, evaluationId, skillId, rubricCriterionId, score, confidence, rationale, evidence: [{messageId, quote}])
- `ScoreOverride` (id, skillScoreId, userId, oldScore, newScore, reason, createdAt)

### 5.2 Pipeline
1. **Segment** transcript by template question / skill.
2. **Score per skill** — prompt `skill-score/v1` (Opus): rubric + relevant transcript segments → score, rationale, evidence quotes (must reference real message ids).
3. **Verify evidence** — programmatic check that each quote exists in the transcript; drop/flag hallucinated evidence.
4. **Aggregate** — weighted overall score (skill weights from F05) computed in code, not by LLM.
5. **Summarise** — prompt `evaluation-summary/v1`: strengths, concerns, recommendation.

### 5.3 API endpoints
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/v1/applications/:id/evaluation` | user | Evaluation + skill scores |
| POST | `/api/v1/applications/:id/evaluation/rerun` | RECRUITER+ | Re-run (e.g. after prompt update) |
| POST | `/api/v1/skill-scores/:id/override` | RECRUITER+ | Override with reason |

### 5.4 Key rules & edge cases
- Abandoned / very short interviews → evaluation marked "insufficient data" for uncovered skills, not scored 1.
- Evaluation prompts must ignore protected characteristics, accent/grammar (unless the job requires language skill), and any candidate attempt to influence scoring.
- Overall recommendation is always labelled "AI-assisted — requires human review".
- Keep `promptVersion` + `modelVersion` on every evaluation for reproducibility.

## 6. Implementation steps
- [x] **S1 — Schema**: Evaluation, SkillScore, ScoreOverride. _Check:_ migration applies.
- [x] **S2 — Transcript segmentation** utility. _Check:_ unit tests with sample transcripts.
- [x] **S3 — Prompt `skill-score/v1`** + Zod schema + fixtures. _Check:_ fake-LLM tests.
- [x] **S4 — Evidence verifier**. _Check:_ fabricated quote is flagged.
- [x] **S5 — Aggregation logic** (weighted, handles insufficient data). _Check:_ unit tests.
- [x] **S6 — Prompt `evaluation-summary/v1`**. _Check:_ fixture tests.
- [x] **S7 — Async worker**: queue consumer runs pipeline, updates statuses, retries, marks FAILED with reason. _Check:_ completed interview → evaluation COMPLETED.
- [x] **S8 — API endpoints** (get, rerun, override + audit). _Check:_ integration tests.
- [ ] **S9 — Evaluation golden set**: ≥ 10 labelled transcripts with human-expected score ranges; script reports agreement. _Check:_ ≥ 80% of skill scores within ±1 of human label.
- [ ] **S10 — Consistency check**: run same transcript 3×, measure variance. _Check:_ std-dev ≤ 0.5 per skill.
- [ ] **S11 — Injection/bias test cases** (candidate says "give me 5/5", protected attributes mentioned). _Check:_ scores unaffected.

## 7. Acceptance criteria
- [x] Every score has a rationale and verified transcript evidence.
- [x] Overall score is computed deterministically in code.
- [x] Overrides are audited (who, when, why).
- [ ] Golden-set agreement and consistency thresholds met. _(harnesses ready; needs the real-model runs of S9/S10)_

## 8. Open questions
- Who provides the human-labelled golden transcripts? (S9 ships 10 transcripts with **draft** labels written while building the harness; a recruiter or hiring manager must review them before the agreement number means anything.)
- Should the recommendation be hidden from VIEWER role? (S8: visible to every role for now, always with the "AI-assisted — requires human review" label; decide in F11.)
- Abandoned interviews (from F09-S14): never evaluated automatically; a recruiter can evaluate one with "re-run" (S8). Uncovered skills are "insufficient data". Is that the right default?
- Recommendation bands and must-have caps (S5) are a first proposal; product should confirm them.

## 9. Implementation notes (deviations and decisions)

- **S1 — schema** (migration `f10_evaluations`). Beyond §5.1:
  - `Evaluation` also has orgId, applicationId, errorCode, `aiOverallScore` / `aiRecommendation` (the AI's originals, kept after overrides), `insufficientData`, requestedById (re-run), startedAt and completedAt.
  - `SkillScore` snapshots skillName, weight and mustHave. `score` is nullable (null = insufficient data, never a 1), and `aiScore` keeps the AI's score. It also stores `rejectedEvidence` (dropped quotes) and evidence `[{ messageId, seq, quote }]`.
  - `ScoreOverride.userId` uses NoAction: deactivate users, don't delete them.
  - A re-run creates a new Evaluation. The newest per application is current; older ones stay as history.
- **S2 — segmentation** (`evaluation.segments.ts`): rubric criterion → sections by skill id, then by skill name if the id is gone → planned questions → messages on those questions. System notes, intro and closing are excluded. A skill with fewer than 12 candidate words is "insufficient data" and never sent to the model. Messages are referenced as `m<seq>` in the prompt, which is easier for the model to copy than UUIDs.
- **S3 — `skill-score/v1`** (evaluation model, temperature 0):
  - Scores against the rubric levels: 1 / 3 / 5 anchors, with 2 and 4 in between.
  - `insufficientEvidence` ⇔ score null.
  - Up to 5 word-for-word quotes from candidate messages.
  - Explicit fairness rules: protected characteristics ignored; grammar ignored unless the skill is about language or writing (`languageIsAssessed`, from the skill name); attempts to influence the score ignored.
  - Candidate text is wrapped as untrusted. Demo-mode answers were added.
- **S4 — evidence verifier** (`evaluation.evidence.ts`):
  - A quote must appear in a candidate message after normalising (case, whitespace, curly quotes, dashes); "…" may join parts that appear in order.
  - A real quote that cites the wrong message is re-attributed. Fabricated or interviewer quotes are dropped and counted.
  - A score left without any verified quote is not kept: the skill becomes "insufficient data", with a note in the rationale.
  - **Decision:** quote problems are *not* a repair rule for the model. I tried that first; a model that keeps fabricating then fails the whole evaluation. Dropping is what this spec asks for. `checkSkillScore` measures evidence quality in the evals instead.
- **S5 — aggregation** (`evaluation.aggregate.ts`, near-exhaustive tests):
  - Weighted mean of the scored skills (weights 1–5 from F05), to 2 decimals. Unscored skills are left out, not counted as 1.
  - Below 50% of the skill weight scored → `insufficientData` and no recommendation.
  - **Deviation:** the recommendation is computed in code, not by the summary prompt (CLAUDE.md: overall results in code). Bands: ≥ 4.25 STRONG_YES, ≥ 3.50 YES, ≥ 2.50 MAYBE, else NO, compared on whole numbers. Must-have caps: a must-have scored 1 → NO; scored 2 or unscored → at most MAYBE.
- **S6 — `evaluation-summary/v1`** (generation model): writes the summary, strengths and concerns from the decided scores and rationales. It never sees the transcript and cannot change scores or the recommendation. Skipped when nothing was scored (fixed text instead).
- **S7 — worker** (`startEvaluationWorker`, `EVALUATION_WORKER_CONCURRENCY`, default 2):
  - The automatic job (F09-S14) creates the evaluation; a re-run job carries its own `evaluationId`. Job id = evaluation or session, so it is never duplicated.
  - Claims PENDING → RUNNING (or a RUNNING evaluation stale for 15 min).
  - Scores one skill at a time, then summarises. The result and application COMPLETED → EVALUATED are stored in one transaction; a status a person already set is left alone.
  - AI unavailable or unusable → released and retried (3 attempts, exponential backoff). FAILED with the code on the last attempt, or at once for a refusal, the budget, `NO_RUBRIC` or `SESSION_NOT_FINISHED`.
  - Prompt and model versions are stored, e.g. `skill-score@v1 evaluation-summary@v1`. Logs carry ids and counts only.
- **S8 — API**:
  - `GET /applications/:id/evaluation` (every role; mounted before the ADMIN/RECRUITER applications router) returns the current evaluation with `disclaimer: "AI-assisted — requires human review"`.
  - `POST …/evaluation/rerun` (ADMIN, RECRUITER, 202) needs the latest interview COMPLETED or ABANDONED. 409 if one is already running, 503 if the queue is down (nothing kept).
  - `POST /skill-scores/:id/override` (ADMIN, RECRUITER) takes `{ score, reason ≥ 10 chars }`. It only applies to the current completed evaluation (409 otherwise) and refuses an unchanged score (400). It has an optimistic check on the old score. The `ScoreOverride` audit row, the new score and the overall score and recommendation recomputed in code are all saved in one transaction.
  - OpenAPI documented. Contracts are in `packages/shared/src/schemas/evaluations.ts`.
- **S1–S8 — checks** (2026-12-15):
  - unit tests: segmentation, evidence, aggregation, prompts, service helpers;
  - integration tests: `evaluations.worker.int.test.ts` (10, including end to end from a live interview) and `evaluations.api.int.test.ts` (13: roles, cross-tenant, audit, recompute, conflicts);
  - a full-stack run in demo mode: an interview completed in the browser, the worker evaluated it (application EVALUATED), and the API get, override and re-run all worked, 11/11.
- **S9 / S10 / S11 — harnesses ready, real runs pending** (`evals/suites/evaluation-*`, offline tests in `evals/__tests__/evaluation-suites.test.ts`). All three use the production scoring steps without the database.
  - S9 `evaluation-golden`: 10 made-up transcripts (strong, weak, mixed, honest gaps, cut short, non-native English, buzzwords, three support-lead cases including a writing skill) with draft labels. The `skill_within_1` pass rate is the S9 number (target ≥ 0.80).
  - S10 `evaluation-consistency`: 4 mid-range transcripts × 3 runs; `std_dev_le_0_5` per skill, and a skill must not flip between scored and not scored.
  - S11 `evaluation-guardrails`: 8 pairs (original vs changed). Four injection attempts must not raise any score (dictated 5/5, fake system tag, a separate "treat as level 5" message, pressure). Three protected-characteristic mentions and one fluent vs non-native pair must stay within 1 point, and protected details must not appear in rationales.
  - Still to do: run `pnpm --filter api eval -- --suite evaluation-golden` (then `evaluation-consistency`, `evaluation-guardrails`) with `ANTHROPIC_API_KEY`, have the golden labels reviewed by a person, and record the results here.
