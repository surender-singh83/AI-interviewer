# F06 — Candidate Management & Interview Invites

| Field | Value |
|---|---|
| Status | Done |
| Phase | 1 — Core |
| Depends on | F05 |

## 1. Overview
Recruiters add candidates to a job (manually or via CSV), attach resumes, and send secure,
expiring interview invite links. Candidates access the interview without creating an account.

## 2. Goals
- Candidate records scoped to the organisation, linked to one or more jobs.
- Resume upload with text extraction (input for personalised questions in F08/F09).
- Secure single-use invite links with expiry, and a pipeline status per candidate.

## 3. Out of scope
- Scheduling with calendars, ATS sync, candidate self-signup portals.

## 4. User stories
- As a **recruiter**, I want to add a candidate with resume to a job and send an interview link.
- As a **recruiter**, I want to bulk import candidates from CSV.
- As a **candidate**, I want a clear invite email and a landing page explaining the interview, with a consent step.
- As a **recruiter**, I want to resend or revoke an invite.

## 5. Design

### 5.1 Data model
- `Candidate` (id, orgId, firstName, lastName, email, phone?, resumeFileId?, resumeText?, createdAt) — unique (orgId, email)
- `Application` (id, jobId, candidateId, status: `INVITED | IN_PROGRESS | COMPLETED | EVALUATED | REJECTED | ADVANCED | EXPIRED`, createdAt)
- `InterviewInvite` (id, applicationId, tokenHash, expiresAt, sentAt, openedAt, usedAt, revokedAt)
- `ConsentRecord` (id, applicationId, consentVersion, acceptedAt, ip, userAgent)

### 5.2 API endpoints
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/v1/candidates` | user | List / search |
| POST | `/api/v1/candidates` | RECRUITER+ | Create (+ optional resume) |
| GET/PATCH/DELETE | `/api/v1/candidates/:id` | RECRUITER+ | Detail / update / delete (GDPR-style erase) |
| POST | `/api/v1/jobs/:jobId/candidates/import` | RECRUITER+ | CSV import |
| POST | `/api/v1/jobs/:jobId/applications` | RECRUITER+ | Attach candidate to job |
| GET | `/api/v1/jobs/:jobId/applications` | user | Pipeline list |
| POST | `/api/v1/applications/:id/invite` | RECRUITER+ | Send / resend invite |
| POST | `/api/v1/applications/:id/invite/revoke` | RECRUITER+ | Revoke |
| GET | `/api/v1/public/invites/:token` | invite token | Validate token, return job title & instructions |
| POST | `/api/v1/public/invites/:token/consent` | invite token | Record consent, issue short-lived candidate session |

### 5.3 Frontend
- Job detail → **Candidates** tab: pipeline table with status badges, bulk actions.
- Add-candidate dialog (form + resume drop zone); CSV import dialog with preview + error rows.
- Candidate detail drawer: info, resume preview, applications, invite history.
- Public `/interview/[token]` landing: job info, rules, duration, consent checkbox, "Start" button.

### 5.4 Key rules & edge cases
- Invite token: 32+ random bytes, stored **hashed**, default expiry 7 days, single active invite per application.
- After consent, candidate gets a scoped `candidate_session` cookie valid only for that application.
- Resend = revoke old + issue new token.
- Expired / revoked / used tokens show a friendly message (no info leak).
- Candidate PII (resume text, contact) must be excluded from logs.
- Invites (send and resend) need an OPEN job **and** an APPROVED interview template (added by F08-S11; 409 `TEMPLATE_NOT_APPROVED` otherwise).

## 6. Implementation steps
- [x] **S1 — Schema**: Candidate, Application, InterviewInvite, ConsentRecord. _Check:_ migration applies.
- [x] **S2 — Candidate CRUD API** with resume upload + extraction (reuse F05 storage/extraction). _Check:_ integration tests.
- [x] **S3 — Application API**: attach to job, pipeline list, status transitions. _Check:_ duplicate attach → 409.
- [x] **S4 — CSV import**: parse, validate rows, return per-row errors, upsert by email. _Check:_ mixed valid/invalid CSV handled.
- [x] **S5 — Email service abstraction** + invite email template (dev: Mailpit). _Check:_ email visible in Mailpit.
- [x] **S6 — Invite issue / resend / revoke**. _Check:_ old link fails after resend.
- [x] **S7 — Public invite validation + consent + candidate session**. _Check:_ consent recorded; session cookie scoped to application.
- [x] **S8 — Candidates tab UI** (pipeline table, add dialog, bulk invite). _Check:_ browser flow.
- [x] **S9 — CSV import UI**. _Check:_ preview + error rows shown.
- [x] **S10 — Candidate landing page** `/interview/[token]`. _Check:_ valid / expired / revoked states render correctly.
- [x] **S11 — Erase candidate**: delete candidate + files + transcripts (cascade). _Check:_ no residual rows/files.

## 7. Acceptance criteria
- [x] Recruiter can add a candidate, attach to job, send invite; candidate can open link and consent.
- [x] Invite tokens are single-use, expiring, revocable and stored hashed.
- [x] Candidate erase removes all personal data.

## 8. Implementation notes (deviations and decisions)
- **Extra status `NEW`** (attached, not invited yet): attaching and inviting are separate actions,
  so the list in §5.1 needed a starting state. Revoking an invite moves the application back to NEW.
- **`EXPIRED` is persisted lazily**: an INVITED application whose unused invite has run out is
  switched to EXPIRED when the pipeline, the application or the link is read (no scheduler yet).
- **Status changes** use `POST /api/v1/applications/:id/status` (same shape as jobs). Recruiters may
  only reject or advance (`APPLICATION_STATUS_TRANSITIONS` in `packages/shared`); the other moves
  belong to the system (invite, F09 interview, F10 evaluation).
- **Extra endpoints**: `POST/GET /candidates/:id/resume` (upload/download; resume text is kept on
  the candidate only), `GET /api/v1/session` (the candidate's own interview, for the landing page
  and F09).
- **Invites need an OPEN job.** A link also stops working when the job is no longer open or the
  candidate was rejected/advanced (shown as "no longer active").
- **Single-use** means the link is used up by the consent step. Consent sets an httpOnly
  `aii_candidate` cookie (JWT with its own audience, `Path=/api/v1/session`, 4 h by default) bound to
  that application and invite; resending/revoking the invite ends the session. Reopening the used
  link in the same browser shows the ready screen; elsewhere it says "already used".
- **Consent keeps the status INVITED**; F09 moves it to IN_PROGRESS when the interview starts.
- `GET /public/invites/:token` returns 200 with `state` VALID / USED / EXPIRED / REVOKED / INVALID.
  Only VALID carries job and candidate info. Tokens are redacted from request logs.
- **Candidate routes have their own rate limit** (`CANDIDATE_RATE_LIMIT_MAX`, default 120 per IP per
  window) because many candidates can share one office or campus IP.
- **CSV import** imports the valid rows and reports/skips the rest (`?dryRun=true` is the preview).
  Existing candidates (same email) get the file's name/phone; repeated emails in one file are errors.
  The CSV parser is a small in-repo RFC 4180 parser (`lib/csv.ts`), no new dependency.
- **Adding a candidate whose email already exists** reuses that candidate without changing their
  details (the response says so).
- **Email (S5)**: the `Mailer` abstraction already existed from F04; this spec added a shared HTML
  layout (`lib/email-template.ts`) and the interview invite template.
- **Erase (S11)** deletes the candidate, applications, invites, consent records and the resume
  (row and stored bytes). Transcripts and evaluations will cascade from the application in F09/F10.
- **VIEWER** can see pipelines and the candidate list, but not candidate details (contact, resume).
- The consent text (`CONSENT_TEXT`, version `CONSENT_VERSION`) is a draft pending legal review.

## 9. Open questions
- Consent / privacy text — needs legal input.
- Data retention period for candidate data (e.g. 180 days)?
