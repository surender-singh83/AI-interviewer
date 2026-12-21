# F11 — Recruiter Dashboard & Reports

| Field | Value |
|---|---|
| Status | Done |
| Phase | 3 — Evaluation |
| Depends on | F10 |

## 1. Overview
Where recruiters spend their time: an overview dashboard, a per-job candidate comparison view, and a
detailed candidate report (transcript + scores + evidence) with decision actions and PDF export.

## 2. Goals
- At-a-glance pipeline health across jobs.
- Fast comparison of candidates for one job.
- Rich, shareable candidate report.
- Record hiring decisions (advance / reject) with notes.

## 3. Out of scope
- Advanced analytics / BI, ATS export integrations, automated candidate emails on decision.

## 4. User stories
- As a **recruiter**, I want to see how many interviews are pending, completed and awaiting review.
- As a **recruiter**, I want to sort candidates for a job by overall or per-skill score.
- As a **hiring manager**, I want to read a candidate report with transcript and evidence and download it as PDF.
- As a **recruiter**, I want to mark a candidate as advanced or rejected with a note.

## 5. Design

### 5.1 Data model
- `ApplicationDecision` (id, applicationId, decision: `ADVANCE | REJECT | HOLD`, note, decidedById, createdAt)
- `ReviewNote` (id, applicationId, authorId, body, createdAt)
- Reads from Application, InterviewSession, Evaluation, SkillScore, SessionEvent.

### 5.2 API endpoints
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/v1/dashboard/summary` | user | Counts by status, recent activity, avg scores |
| GET | `/api/v1/jobs/:jobId/results` | user | Candidates + overall/per-skill scores (sortable, filterable) |
| GET | `/api/v1/applications/:id/report` | user | Full report payload |
| GET | `/api/v1/applications/:id/report.pdf` | user | PDF export |
| POST | `/api/v1/applications/:id/decision` | RECRUITER+ | Record decision |
| GET/POST | `/api/v1/applications/:id/notes` | user / RECRUITER+ | Review notes |

### 5.3 Frontend
- `/dashboard`: KPI cards (open jobs, invites sent, completed, awaiting review), activity feed, jobs needing attention.
- `/jobs/[id]/results`: comparison table — overall score, recommendation badge, per-skill heat-map columns, status filter, sort.
- `/applications/[id]`: report page — header (candidate, job, recommendation, overall score), skill score cards with rationale + evidence (click → jumps to transcript message), full transcript, session events (tab switches, pastes), overrides, notes, decision buttons, "Download PDF".
- Load the `dataviz` skill before building any chart.

### 5.4 Key rules
- Clear "AI-assisted — requires human review" label on all scores.
- Overridden scores shown with original value and override reason.
- PDF excludes internal-only fields (LLM ids, cost).

## 6. Implementation steps
- [x] **S1 — Schema**: ApplicationDecision, ReviewNote. _Check:_ migration applies.
- [x] **S2 — Dashboard summary API** (efficient aggregate queries). _Check:_ integration test with seeded data.
- [x] **S3 — Job results API** (sort/filter, pagination). _Check:_ sorted by skill score correctly.
- [x] **S4 — Report API** assembling all report sections. _Check:_ snapshot test.
- [x] **S5 — Decision + notes APIs** (updates Application status). _Check:_ decision reflected in pipeline.
- [x] **S6 — Dashboard page**. _Check:_ KPIs match seeded data.
- [x] **S7 — Results comparison page** with heat-map. _Check:_ browser verification.
- [x] **S8 — Candidate report page** with evidence → transcript linking. _Check:_ clicking evidence scrolls/highlights message.
- [x] **S9 — Override UI** (calls F10 override API). _Check:_ override shows reason & original.
- [x] **S10 — PDF export** (server-side render, e.g. Playwright print or react-pdf). _Check:_ PDF matches report content.
- [x] **S11 — Seed script** with realistic demo data (fake candidates only). _Check:_ demo-ready environment in one command.

## 7. Acceptance criteria
- [x] Recruiter can go from dashboard → job → candidate report → decision in ≤ 4 clicks.
- [x] Every score in the UI links to its evidence.
- [x] PDF export works and excludes internal fields.

## 8. Open questions
- Who can see reports — whole org or only job's assigned recruiters? **For now: every signed-in role
  of the organisation (VIEWER included, so hiring managers can read reports and recommendations).**
  Decisions, notes, overrides and re-runs need ADMIN or RECRUITER. Revisit with job assignment.
- Shareable read-only report links for external hiring managers? Not built (needs F12: expiring,
  hashed tokens, audit). The PDF is the sharing path for now.
- Should a pipeline status change on the Candidates tab (F06 "Advance"/"Reject") also write an
  `ApplicationDecision`? Today only the report's decision buttons do; the F06 menu changes the
  status without a note or audit row.
- ~~PDFs use the built-in fonts (Windows-1252)~~ — 2026-12-16: the PDF embeds DejaVu Sans (`dejavu-fonts-ttf`): Latin incl. extended, Greek, Cyrillic, ₹ and common symbols. Characters the font lacks (CJK, Devanagari, emoji) still print as "?"; add a Noto font per script if those interviews come.
- Deleting an organisation (F12 erasure) must delete score overrides, decisions and notes first:
  their NO ACTION user references block the cascade (see `scripts/seed-demo.ts`). The F10 schema
  comment that said otherwise was corrected.

## 9. Implementation notes (deviations and decisions)
- **Decisions** are append-only (`ApplicationDecision`); the newest is current. ADVANCE → ADVANCED,
  REJECT → REJECTED (pipeline rules from F06), HOLD keeps the status. Only after the interview
  (COMPLETED, EVALUATED, ADVANCED); 409 otherwise. The move and the record are one transaction
  with an optimistic status check. Logs carry ids and the decision only (notes may name people).
- **"Awaiting review"** = COMPLETED or EVALUATED with no decision at all (HOLD counts as reviewed).
- **Extra endpoint** `GET /dashboard/review-queue` (paginated, longest waiting first) backs the
  dashboard's "Awaiting review" card and the Reports nav page, which had no spec of its own.
- **Job results** sort and page in memory: a per-skill sort cannot be one Prisma query, and a job's
  interviewed candidates are expected in the hundreds. Rows = applications with a finished
  interview (COMPLETED / ABANDONED / TERMINATED); missing scores always sort last; ties by name.
- **Report** uses the session the current evaluation is based on (else the latest session). It
  reuses the F10 evaluation shape, so JSON includes model/prompt versions for staff; the **PDF**
  leaves out model and prompt versions, ids and error codes (tested).
- **PDF** rendered on the server with `pdfkit` (new dependency; small, no browser needed).
  Footer on every page repeats the disclaimer.
- **Charts** (dataviz skill): pipeline = one-series horizontal bars (no legend, direct values);
  heat map = ordinal single-hue blue ramp, separate light and dark steps, validated with
  `validate_palette.js --ordinal` against the white and dark (#262626) cards; each cell prints its
  number, "n/a" (neutral, outside the ramp) means insufficient data, a pencil marks overrides.
- **Every score links to its evidence:** heat-map cells link to `/applications/:id#skill-<id>`;
  each quote on a skill card scrolls to, focuses and highlights its transcript message.
- **Body limit:** `/applications` routes accept 32 kB JSON (a 5,000-character note in a
  multi-byte script).
- **Seed (S11):** `pnpm demo:seed` applies migrations and (re)creates the "Northwind Demo"
  organisation: 3 staff accounts (`demo.admin|recruiter|viewer@example.com`, password from
  `SEED_DEMO_PASSWORD` or the printed local default), 3 open jobs (one without an approved plan),
  15 fictional candidates at every stage, transcripts, evaluations (overall score and
  recommendation from the real aggregation code, evidence quoted from the transcript), one
  override, decisions and notes. Seeded sessions set `evaluationQueuedAt` so the timer sweep does
  not queue new evaluations. Refuses NODE_ENV=production.
- **Verification:** API integration tests (dashboard counts with a second org, review queue, sort
  by skill both ways, filters, pagination, report snapshot, PDF text, decisions, notes, roles,
  cross-tenant), unit tests (sorting, activity merge, attention list, decision rules over every
  status, PDF text safety), web unit tests, and a browser run on the seeded org (22/22): KPIs match
  the database, sort by skill, evidence click scrolls/highlights/focuses the message, override
  shows the AI original and the reason, dashboard → job → candidate → decision in 4 clicks, PDF
  downloads, VIEWER sees no edit or decision buttons. Scores in the demo come from seeded data and
  the demo AI; real-model quality is F10's pending work (S9–S11).
