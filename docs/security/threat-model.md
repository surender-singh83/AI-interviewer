# Threat model (F12-S1)

Status: **draft for team review** (the spec's check is a team review; this document is the input).
Scope: the API (`apps/api`), web app (`apps/web`), PostgreSQL, Redis, file storage, the Claude API.
Method: data flows, trust boundaries, then STRIDE per boundary. Controls name the code that
implements them so the list can be re-checked.

## 1. Assets

| Asset                                                   | Why it matters                                                  |
| ------------------------------------------------------- | --------------------------------------------------------------- |
| Candidate PII: name, email, phone, resume file and text | Personal data (GDPR / DPDP); leaks harm real people             |
| Interview transcripts, evaluations, notes, decisions    | Personal data plus hiring outcomes; tampering changes decisions |
| Staff accounts and sessions                             | Access to every candidate of an organisation                    |
| Invite tokens and candidate sessions                    | Access to one interview                                         |
| Interview plans and rubrics                             | Customer IP; leaking them lets candidates prepare answers       |
| LLM budget / API key                                    | Direct cost; key compromise = unbounded spend                   |
| Audit log                                               | Evidence of who did what; must not be editable                  |

## 2. Actors

Staff (ADMIN, RECRUITER, VIEWER, one organisation each), candidates (invite link only), anonymous
internet users, the Claude API (third party), operators (cloud, database), the nightly retention
job (SYSTEM).

## 3. Data flows and trust boundaries

```
 Browser (staff) ──HTTPS, httpOnly cookies──▶ Web (Next.js) ──fetch──▶ API ──▶ PostgreSQL
 Browser (candidate) ─invite token / session cookie─────────────────────▶ API ──▶ Redis (limits, queues)
                                                                         API ──▶ File storage (private)
                                                                         API ──▶ Claude API (prompts with
                                                                                 transcript excerpts)
                                                          BullMQ workers ──▶ same stores (evaluation,
                                                                             timers, retention purge)
```

Boundaries: (B1) internet → web/API; (B2) API → database/storage/Redis; (B3) API → Claude API;
(B4) organisation ↔ organisation inside one database; (B5) candidate text → model prompt.

## 4. STRIDE

| #   | Boundary | Threat                                                                    | Controls                                                                                                                                         | Residual risk / follow-up                                                                     |
| --- | -------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| S1  | B1       | Spoofing a staff user (credential stuffing)                               | bcrypt hashes, failed-login limits per email and IP (F04-S9), httpOnly SameSite cookies, short access tokens with rotating refresh               | No MFA yet; no breached-password check                                                        |
| S2  | B1       | Spoofing a candidate (guessing invite links)                              | 256-bit tokens stored hashed, expiry, single use, per-IP limits (F06)                                                                            | Link forwarding by the candidate                                                              |
| S3  | B1       | Using a leaked file link                                                  | Signed links name one file in one org, expire after 5 min, `Referrer-Policy: no-referrer` (F12-S6)                                               | Link usable by anyone for 5 min                                                               |
| T1  | B4       | Tampering with another organisation's data                                | Every query filters by `orgId` (`scoped()`), cross-tenant returns 404; automated suite over every route (`tenant-isolation.int.test.ts`, F12-S9) | Raw SQL must keep the filter by hand (`averageCurrentScore`)                                  |
| T2  | B5       | Prompt injection changing scores or instructions                          | Candidate text delimited as untrusted data, injection suites (F09/F10), scores computed in code, evidence quotes verified against the transcript | New attack phrasings; eval suite pending a key (F10-S9)                                       |
| T3  | B1       | Malicious upload (malware, macros, PDF JavaScript, disguised executables) | Type from magic bytes, size limits, built-in rules, ClamAV hook that fails closed (F12-S7)                                                       | Without ClamAV configured only the built-in rules run                                         |
| T4  | B1       | XSS via candidate or model text                                           | React escaping, no raw HTML rendering of model output, CSP on web and API (F12-S2)                                                               | `style-src 'unsafe-inline'` (styles only; scripts need a per-request nonce)                   |
| R1  | all      | Denying a sensitive action                                                | Append-only audit log of views, changes, exports, deletes, decisions; SYSTEM entries for purges (F12-S4)                                         | App-level only: a DB operator can still delete rows (add DB permissions / WORM export in F14) |
| I1  | B2       | PII in logs                                                               | Header redaction plus `redactPii` on every record and message (F12-S3); services log ids only                                                    | Third-party library messages outside pino                                                     |
| I2  | B3       | PII sent to the model                                                     | Only the fields a prompt needs; no protected characteristics                                                                                     | Data processing terms with the provider                                                       |
| I3  | B1       | Direct object access to stored files                                      | Storage is not served; downloads go through authorised routes or signed links                                                                    | Cloud bucket policies in F14                                                                  |
| I4  | B2       | Data kept longer than needed                                              | Per-org retention period with nightly purge, manual erase, export for access requests (F12-S8)                                                   | Backups keep deleted data until they expire                                                   |
| D1  | B1       | Exhausting the API                                                        | Global per-IP limit, per-route limits (docs/security/rate-limits.md), body size limits                                                           | Volumetric attacks need an edge WAF (F14)                                                     |
| D2  | B3       | Burning the LLM budget                                                    | Per-user AI limits, per-session message limits (F12-S10), org monthly budget (F07)                                                               | —                                                                                             |
| E1  | B1       | Privilege escalation (VIEWER → write)                                     | `requireRole` on every write route, role tests per endpoint                                                                                      | —                                                                                             |
| E2  | B1       | Clickjacking a decision button                                            | `frame-ancestors 'none'`, `X-Frame-Options: DENY`                                                                                                | —                                                                                             |

## 5. Responsible-AI risks

| Risk                                    | Control                                                                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Automated decision without human review | AI never changes pipeline status; decisions only by staff (F11); "AI-assisted — requires human review" on every score                  |
| Bias against groups                     | No protected attributes collected or asked; score distribution report per job over time with override and disagreement rates (F12-S12) |
| Candidates unaware of AI use            | Disclosure first on the invite page, consent text, `/candidate-privacy` notice (F12-S11)                                               |

## 6. Review

- [ ] Reviewed by engineering lead
- [ ] Reviewed by security / DPO
- [ ] Target regulations decided (GDPR, India DPDP, NYC LL 144: see F12 §8)
