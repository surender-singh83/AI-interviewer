# F05 — Job / Role Management

| Field | Value |
|---|---|
| Status | Done |
| Phase | 1 — Core |
| Depends on | F04 |

## 1. Overview
Recruiters create jobs (roles they hire for) with a job description, required skills, seniority and
interview settings. A job is the anchor for interview templates (F08) and candidates (F06).

## 2. Goals
- CRUD for jobs with a lifecycle (`DRAFT → OPEN → CLOSED → ARCHIVED`).
- Structured skills list (with weights) to drive question generation and scoring.
- Optional JD file upload with text extraction.

## 3. Out of scope
- Job board publishing, ATS integrations.

## 4. User stories
- As a **recruiter**, I want to create a job from a JD so the AI can tailor the interview.
- As a **recruiter**, I want to set skills, their weight, and interview duration.
- As a **recruiter**, I want to search/filter my jobs by status.

## 5. Design

### 5.1 Data model
- `Job` (id, orgId, createdById, title, department, location, employmentType, seniority: `JUNIOR | MID | SENIOR | LEAD`, descriptionText, status, createdAt, updatedAt)
- `JobSkill` (id, jobId, name, category: `TECHNICAL | BEHAVIORAL | DOMAIN`, weight 1–5, mustHave bool)
- `JobInterviewSettings` (jobId, durationMinutes, maxQuestions, language, difficulty, allowFollowUps)
- `FileAsset` (id, orgId, kind, storageKey, mimeType, sizeBytes, extractedText) — reused by F06

### 5.2 API endpoints
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/v1/jobs` | user | List (filter: status, search; paginated) |
| POST | `/api/v1/jobs` | RECRUITER+ | Create |
| GET | `/api/v1/jobs/:id` | user | Detail incl. skills & settings |
| PATCH | `/api/v1/jobs/:id` | RECRUITER+ | Update |
| POST | `/api/v1/jobs/:id/status` | RECRUITER+ | Lifecycle transition |
| PUT | `/api/v1/jobs/:id/skills` | RECRUITER+ | Replace skills list |
| POST | `/api/v1/jobs/:id/jd-upload` | RECRUITER+ | Upload PDF/DOCX JD → extract text |
| POST | `/api/v1/jobs/:id/extract-skills` | RECRUITER+ | AI-suggest skills from JD (uses F07; can ship after F07) |

### 5.3 Frontend
- `/jobs` list (table, status tabs, search, empty state).
- `/jobs/new` multi-step form: Basics → Description → Skills → Interview settings.
- `/jobs/[id]` detail with tabs: Overview, Template (F08), Candidates (F06), Results (F11).

### 5.4 Key rules & edge cases
- Only `OPEN` jobs can have new interview invites sent.
- Editing skills after interviews exist → warn that templates may need regenerating.
- JD upload: max 5 MB, PDF/DOCX only, virus-scan hook point (F12).

## 6. Implementation steps
- [x] **S1 — Schema**: Job, JobSkill, JobInterviewSettings, FileAsset. _Check:_ migration applies.
- [x] **S2 — Shared schemas**: Zod create/update/list-query schemas in `packages/shared`. _Check:_ used by both apps.
- [x] **S3 — CRUD API** (tenant-scoped) + lifecycle transitions with allowed-transition map. _Check:_ illegal transition → 409.
- [x] **S4 — Skills API**: replace list atomically. _Check:_ integration test.
- [x] **S5 — File storage abstraction**: `StorageService` interface with local-disk impl (S3/Blob impl in F14). _Check:_ upload/download in dev.
- [x] **S6 — JD upload + text extraction** (pdf-parse / mammoth). _Check:_ sample PDF → text stored.
- [x] **S7 — Jobs list page**. _Check:_ filters + pagination work.
- [x] **S8 — Create/edit job wizard**. _Check:_ create job end-to-end in browser.
- [x] **S9 — Job detail page shell** with tabs. _Check:_ tabs route correctly.
- [ ] ~~**S10 — AI skill extraction**~~ — **moved to F07-S11** (it needs the LLM layer). _Check:_ suggested skills shown, recruiter can accept/edit.

## 7. Acceptance criteria
- [x] Recruiter can create, edit, open, close and archive a job.
- [x] Skills with weights persist and are visible on the job detail.
- [x] VIEWER role can read but not modify.

## 8. Open questions
- Multiple interview rounds per job (e.g. screening + technical)? MVP assumes one round.

## 9. Implementation notes (deviations & decisions)
- **S10 moved to F07-S11**: AI skill suggestions need the LLM layer (F07), which doesn't exist yet. Keeping it here would leave F05 open and block F06; the endpoint `POST /jobs/:id/extract-skills` and the "suggested skills" UI in the Skills step now ship with F07.
- **S1**: models per §5.1 plus `JobSkill.position` (display order), `Job.jdFileId` (current JD file, 1:1) and `FileAsset.originalName` / `createdById`. `descriptionText` is `TEXT` (max 20 000 chars, enforced by the shared schema). Migration `*_f05_jobs`. Index `(orgId, status, updatedAt)` serves the list page.
- **S2**: `packages/shared/src/schemas/jobs.ts` — create/update/list-query/skills/status schemas, enums, `JOB_STATUS_TRANSITIONS` + `canTransitionJob`, `jobOpenBlockers`, defaults. Blank optional fields (department, location) are stored as `null`. Skill names unique per job, case-insensitive; max 30 skills; weight 1–5.
- **S3**: lifecycle DRAFT→OPEN|ARCHIVED ("discard draft"), OPEN→CLOSED, CLOSED→OPEN|ARCHIVED, ARCHIVED→CLOSED ("unarchive"); illegal → 409 with `details: { from, to, allowed }`. **Added rule:** a job can only be opened with a description and ≥ 1 skill (409 with `details.blockers`; same function drives the UI). Archived jobs are read-only (409). Status changes are optimistic (`updateMany where status = from`), so concurrent changes get a 409 instead of being overwritten. Reads: any role; writes: ADMIN/RECRUITER (VIEWER read-only). Cross-tenant ids → 404.
- **S4**: `PUT /jobs/:id/skills` deletes + recreates in one transaction; invalid lists (e.g. duplicates) fail validation before anything changes. An open job cannot drop to zero skills. The "warn when interviews exist" rule (§5.4) waits for interviews to exist (F09).
- **S5**: `lib/storage.ts` — `StorageService` (`put/get/delete`), local-disk implementation under `STORAGE_LOCAL_DIR` (default `apps/api/storage`, gitignored) with strict key validation (no traversal), in-memory implementation for tests. Keys: `<orgId>/job-descriptions/<uuid>.<ext>`. `GET /jobs/:id/jd-file` downloads the original (attachment, `no-store`).
- **S6**: `multer` (memory, 5 MB, one file, UTF-8 file names) → type detected from the bytes (`%PDF-` / DOCX zip), never from the name or client MIME → `scanUpload` hook (no-op until F12) → text via `pdf-parse` v2 / `mammoth`, normalised and capped → bytes stored, then `FileAsset` + job updated in one transaction (stored bytes are removed again if that fails; the previous JD file is deleted on replacement). The extracted text **replaces** the job description (the recruiter edits it in the wizard). Scanned/empty PDFs → 400 with a clear message. Tests use a generated PDF (`src/test/sample-pdf.ts`); DOCX is covered by type detection only (no DOCX fixture yet).
- **S7**: `/jobs` — status tabs, debounced search (title/department/location), pagination; state lives in the URL (`?status=&q=&page=`). Empty states for "no jobs" and "no matches".
- **S8**: wizard Basics → Description → Skills → Interview settings. Basics creates a DRAFT immediately (`/jobs/new` → `/jobs/[id]/edit?step=description`) so every later step saves on "continue" and the JD upload has a job to attach to; the same wizard edits existing jobs. Forms use the shared schemas (the Skills step uses `useFieldArray`).
- **S9**: `/jobs/[id]` with route-based tabs Overview / Template (F08) / Candidates (F06) / Results (F11) in a `(tabs)` route group; header shows status and only the transitions the shared map allows (Open is disabled with the blockers as tooltip). `/jobs/[id]/edit` sits outside the group.
- **Verification**: 18 Supertest integration tests (Testcontainers) + service/storage/text unit tests; 34-step headless-Chrome journey (wizard incl. real PDF upload, lifecycle, tabs, filters, pagination, VIEWER read-only).
