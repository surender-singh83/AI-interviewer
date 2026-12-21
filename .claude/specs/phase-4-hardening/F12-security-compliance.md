# F12 — Security & Data Protection

| Field | Value |
|---|---|
| Status | In Progress |
| Phase | 4 — Hardening |
| Depends on | F04–F11 (baseline items are built inside those specs; this spec audits and completes) |

## 1. Overview
The product handles candidate PII (names, emails, resumes, interview transcripts) and makes
AI-assisted hiring recommendations. This spec covers security hardening, privacy, auditability
and responsible-AI controls.

## 2. Goals
- OWASP Top 10 coverage for API and web app.
- PII minimisation, encryption, retention and erasure.
- Full audit trail of sensitive actions.
- Responsible AI: transparency, human review, bias monitoring.

## 3. Out of scope
- Formal certifications (SOC 2 / ISO 27001) — this spec prepares the ground.

## 4. User stories
- As an **org admin**, I want an audit log of who viewed or changed candidate data.
- As a **candidate**, I want to know my interview is AI-conducted and that humans make the decision.
- As an **org admin**, I want candidate data automatically deleted after the retention period.

## 5. Design

### 5.1 Data model
- `AuditLog` (id, orgId, actorType: `USER | CANDIDATE | SYSTEM`, actorId, action, resourceType, resourceId, metadata, ip, createdAt) — append-only
- `Organization.retentionDays` setting

### 5.2 Controls checklist
| Area | Control |
|---|---|
| Transport | HTTPS only, HSTS |
| Headers | CSP, X-Frame-Options, Referrer-Policy (helmet + Next.js headers) |
| AuthN/Z | Covered in F04; re-test tenant isolation on every module |
| Input | Zod validation everywhere; file type sniffing; size limits; malware scan hook on uploads |
| Secrets | Secret manager in deployed envs; secret scanning in CI (gitleaks) |
| Data at rest | DB + storage encryption; resume files private, served via short-lived signed URLs |
| Logging | PII redaction in logger; no prompts/transcripts in logs |
| Rate limits | Auth, invite, session message, LLM-heavy endpoints |
| Dependencies | `pnpm audit` + Dependabot/Renovate |
| LLM | Prompt-injection test suite (F09/F10), output never rendered as raw HTML |

## 6. Implementation steps
- [ ] **S1 — Threat model**: document data flows & STRIDE threats in `docs/security/threat-model.md`. _Check:_ reviewed by team. _Drafted: `docs/security/threat-model.md`; awaiting team review._
- [ ] **S2 — Security headers & CSP** on API and web. _Check:_ securityheaders.com grade A (staging). _Built and tested locally (API + web); the securityheaders.com grade needs staging (F14)._
- [x] **S3 — Logger PII redaction** (emails, phones, resume/transcript fields). _Check:_ test asserts redaction.
- [x] **S4 — Audit log** service + middleware; log views of reports, overrides, decisions, exports, deletes. _Check:_ entries created for each action.
- [x] **S5 — Audit log viewer** (ADMIN only). _Check:_ filter by user/resource.
- [x] **S6 — Signed URLs** for file access; private buckets. _Check:_ direct object URL denied.
- [x] **S7 — Upload hardening**: magic-byte check, malware scan integration point. _Check:_ renamed .exe rejected.
- [x] **S8 — Retention job**: nightly purge of candidate data past `retentionDays`. _Check:_ test with backdated data.
- [x] **S9 — Tenant isolation test suite** across all modules. _Check:_ automated cross-org tests pass.
- [x] **S10 — Rate limit review** on all public / costly endpoints. _Check:_ documented limits table.
- [ ] **S11 — Responsible-AI UX**: AI disclosure on candidate landing, "human review" labels, candidate data request process. _Check:_ copy reviewed. _Built (disclosure banner, `/candidate-privacy`, admin data-request steps); copy awaiting review (legal/product)._
- [x] **S12 — Bias monitoring report**: score distributions per job over time for admins (no protected attributes collected). _Check:_ report renders.
- [x] **S13 — Dependency & secret scanning in CI** (with F14). _Check:_ CI fails on leaked secret / critical vuln.
- [ ] **S14 — Pen-test checklist run** (OWASP ZAP baseline on staging). _Check:_ no high findings open. _Local baseline run: 0 High, 1 issue fixed (`docs/security/pen-test-checklist.md`); staging run pending F14._

## 7. Acceptance criteria
- [ ] No high/critical findings from ZAP + dependency scan. _(Dependency scan clean; ZAP baseline on local dev servers: 0 High. Staging run pending F14.)_
- [x] Sensitive actions are audited; PII never appears in logs.
- [x] Retention and erasure verified end-to-end.

## 8. Open questions
- Target regulations: GDPR, India DPDP Act, EEOC / NYC Local Law 144 (AI hiring audits)? Depends on customer markets.
  NYC LL 144 would also need an independent bias audit and notice 10 business days before use; the
  S12 report is internal monitoring, not that audit.
- ~~Nonce-based CSP for the web app~~ — done 2026-12-16, see S2 note.
- The audit log is append-only in the app; database-level protection (no UPDATE/DELETE grant, or a
  write-once export) belongs with F14.
- ~~Should staff sign-ins and failed logins also go to the audit log?~~ — done 2026-12-16, see S4 note.
- Backups keep erased data until they expire; document the backup retention period with F14.

## 9. Implementation notes (deviations and decisions)
- **Audit log (S4/S5):** `AuditLog` table, append-only, no foreign key on the actor so entries outlive
  erased users and candidates. Ids and enum-like metadata only (never names, emails, notes or
  reasons; tested). Recorded by one route table (`modules/audit/audit.routes-map.ts`) in front of
  the module routers, only for successful (< 400) requests by signed-in users; the response waits
  for the write. A failed write is logged and does not fail the action. Purges are SYSTEM entries.
  Viewer at `/settings/audit` (ADMIN): filter by person, action, record type, record id, dates.
  - **Sign-in events (2026-12-16):** `LOGIN_SUCCEEDED`, `LOGIN_FAILED`, `LOGOUT`, `PASSWORD_RESET`, recorded by the auth service. A failed attempt is recorded only when the email belongs to an account (an unknown email has no organisation), with the account as the resource, no actor, and `reason` WRONG_PASSWORD or ACCOUNT_INACTIVE; never the email. That write is not awaited, so registered emails stay as fast to reject as unknown ones.
- **Logs (S3):** `lib/redact.ts` runs on every record and message: PII field names masked at any depth,
  emails and international phone numbers stripped from free text.
- **Headers (S2):** API CSP allows nothing (`default-src 'none'`, `frame-ancestors 'none'`), HSTS
  2 years; Swagger UI (non-production) gets helmet's self-only CSP. Web: CSP limited to self and the
  API origin, `X-Frame-Options: DENY`, Permissions-Policy, HSTS in production
  (`apps/web/security-headers.ts`).
  - **Nonce CSP (2026-12-16):** `src/proxy.ts` makes a fresh 128-bit nonce per page request: `script-src 'self' 'nonce-…' 'strict-dynamic'`, no `'unsafe-inline'` for scripts. Next.js applies it to its own scripts; the root layout passes it to next-themes' inline script. Reading it in the root layout renders every page per request (static prerendering cannot carry a nonce). `style-src` keeps `'unsafe-inline'` (Radix/Sonner inline `style` attributes; styles cannot run code). The static headers stay in `next.config.ts`. The same change protects `/applications` and `/insights` in the proxy's sign-in redirect; the old matcher missed both (the API was always the authority). Verified: unit tests for the policy and proxy, and the E2E smoke asserts the nonce header with zero CSP console violations on the dev server and the production build.
- **Signed URLs (S6):** local storage has no buckets yet, so links are HMAC tokens (key derived from
  `JWT_ACCESS_SECRET` with HKDF) naming one file in one org, valid 5 minutes, served by
  `GET /files/:token`; `GET /candidates/:id/resume/link` issues them. With S3/Azure (F14) the same
  call returns the provider's pre-signed URL. The cookie-authenticated download routes remain.
- **Uploads (S7):** real type from magic bytes (already F05); built-in rules (EICAR, Word macros, PDF
  launch actions and JavaScript); optional ClamAV via `CLAMAV_HOST`, failing closed (503) when
  unreachable.
- **Retention (S8):** `Organization.retentionDays` (default 365, 30-3650, ADMIN at
  `/settings/data`). Nightly BullMQ job (`RETENTION_CRON`, default 03:00 UTC, Redis lock) erases
  candidates with no activity since the cutoff (candidate, applications, interviews, notes and
  decisions all older; no running interview), through the same erase as the manual action.
- **Export:** `GET /candidates/:id/export` (ADMIN/RECRUITER) returns everything held about a
  candidate as JSON for access requests; model ids and internal fields are left out.
- **Tenant isolation (S9):** `src/test/tenant-isolation.int.test.ts` calls every id-bearing staff route
  with another org's ids (404 required, nothing may change), checks lists, and fails when a route is
  added without a row.
- **Rate limits (S10):** `docs/security/rate-limits.md`; new per-user limits on AI calls and exports
  and per-session limits on the live interview (`middleware/costly-limits.ts`).
- **Bias monitoring (S12):** `GET /insights/score-distribution` and `/insights` (ADMIN): per month,
  evaluations, mean score (and the AI's original), score bands, recommendations, share changed by
  reviewers, share of decisions against the AI; per-skill means. Months under 10 evaluations are
  flagged. Scores and outcomes only; no candidate attributes.
- **CI (S13):** `.github/workflows/security.yml` (gitleaks over git history, `pnpm audit --prod
  --audit-level=high`, on-demand ZAP baseline), `.github/dependabot.yml`, `.gitleaks.toml`. Not run on
  GitHub yet (nothing pushed); verified locally that gitleaks exits 1 on a planted key and the
  audit gate would have failed before the overrides. Overrides in `pnpm-workspace.yaml` pin patched
  body-parser (API, high) and cross-spawn (lint tooling, critical).
- **Pen test (S14):** local ZAP baseline found credentials in the URL when the sign-in form is
  submitted before JavaScript loads; auth forms now declare `method="post"`.
- **Verification:** API tests (audit trail and viewer, privacy settings/export/report/retention,
  signed links and uploads, rate limits, headers, redaction, tenant suite), web unit tests, and a
  browser run on the demo org (19/19): actions appear in the audit log with filters, retention
  validation and save, insights render and filter, export downloads, recruiter refused admin pages,
  privacy notice and headers.
