# F04 — Authentication & Roles

| Field | Value |
|---|---|
| Status | Done |
| Phase | 1 — Core |
| Depends on | F02, F03 |

## 1. Overview
Account-based auth for recruiting staff (organisation-scoped, role-based) and **token-based,
account-less access** for candidates joining an interview via invite link.

## 2. Goals
- Secure email/password login for recruiters with httpOnly cookie sessions.
- Multi-tenant: every record belongs to an `Organization`; users only see their org's data.
- Role-based access control (RBAC).

## 3. Out of scope
- SSO / OAuth (post-MVP), candidate accounts, billing.

## 4. User stories
- As an **org admin**, I want to sign up my company and invite teammates.
- As a **recruiter**, I want to log in and stay logged in securely.
- As a **candidate**, I want to open my invite link and start without creating an account.

## 5. Design

### 5.1 Data model
- `Organization` (id, name, createdAt)
- `User` (id, orgId, email unique, passwordHash, name, role: `ADMIN | RECRUITER | VIEWER`, status, lastLoginAt)
- `RefreshToken` (id, userId, tokenHash, expiresAt, revokedAt, userAgent, ip)
- `PasswordResetToken` (id, userId, tokenHash, expiresAt, usedAt)
- `UserInvite` (id, orgId, email, role, tokenHash, expiresAt, acceptedAt)

### 5.2 API endpoints
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/v1/auth/signup` | none | Create org + admin user |
| POST | `/api/v1/auth/login` | none | Issue access + refresh cookies |
| POST | `/api/v1/auth/refresh` | refresh cookie | Rotate tokens |
| POST | `/api/v1/auth/logout` | user | Revoke refresh token |
| GET | `/api/v1/auth/me` | user | Current user + org |
| POST | `/api/v1/auth/forgot-password` | none | Send reset email |
| POST | `/api/v1/auth/reset-password` | reset token | Set new password |
| POST | `/api/v1/org/invites` | ADMIN | Invite teammate |
| POST | `/api/v1/org/invites/accept` | invite token | Accept & set password |
| GET/PATCH | `/api/v1/org/users` | ADMIN | List / change role / deactivate |

### 5.3 Frontend
- Pages: `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/accept-invite`, `/settings/team`.
- Next.js `proxy.ts` (Next 16 renamed `middleware.ts`) redirects unauthenticated users away from `(recruiter)` routes.
- `useCurrentUser()` hook; role-aware UI (hide actions the user cannot perform).

### 5.4 Key rules & edge cases
- Passwords hashed with argon2id; min 10 chars.
- Access token (JWT, 15 min) + refresh token (7 days, rotated, stored hashed) in httpOnly, Secure, SameSite=Lax cookies.
- Refresh token reuse detection → revoke the whole token family.
- Login rate limit per IP + per email; generic error message (no user enumeration).
- `requireAuth` and `requireRole(...)` middleware; **every** repository query filters by `orgId`.
- Candidate access is handled in F06 (invite token), not via user sessions.

## 6. Implementation steps
- [x] **S1 — Schema**: Prisma models above + migration. _Check:_ migration applies cleanly.
- [x] **S2 — Password & token utils**: argon2 hashing, JWT sign/verify, secure random token + hash helper. _Check:_ unit tests.
- [x] **S3 — Signup & login**: endpoints, cookie issuance. _Check:_ integration test login → `/me` works.
- [x] **S4 — Refresh & logout**: rotation + reuse detection. _Check:_ reused refresh token revokes family.
- [x] **S5 — Auth middleware**: `requireAuth`, `requireRole`, `req.user` / `req.orgId` typing. _Check:_ VIEWER gets 403 on ADMIN route.
- [x] **S6 — Tenant scoping helper**: repository base pattern enforcing `orgId`. _Check:_ test that user of org A cannot read org B data.
- [x] **S7 — Password reset**: token flow + email (dev: log/Mailpit). _Check:_ reset works once, token expires.
- [x] **S8 — Team invites & user management**. _Check:_ invited user can accept and log in with assigned role.
- [x] **S9 — Rate limiting on auth routes** (Redis-backed). _Check:_ 6th failed login in window → 429.
- [x] **S10 — Frontend auth pages + forms**. _Check:_ full signup → login → logout flow in browser.
- [x] **S11 — Route protection + session refresh** in web app (middleware + silent refresh on 401). _Check:_ expired access token is refreshed transparently.
- [x] **S12 — Team settings page**. _Check:_ admin can invite, change role, deactivate.

## 7. Acceptance criteria
- [x] No auth tokens readable from JS (httpOnly only).
- [x] Cross-tenant access is impossible (covered by tests).
- [x] All auth endpoints rate limited; errors don't reveal whether an email exists.

## 8. Open questions
- Email provider (SES / SendGrid / Azure Communication Services) — depends on cloud decision.
- Is SSO (Google / Microsoft) required for MVP?

## 9. Implementation notes (deviations & decisions)
- **S1**: models as §5.1 plus: `RefreshToken.familyId` (rotation family for reuse detection), `UserInvite.revokedAt` + `invitedById`, `UserStatus` enum (`ACTIVE | DEACTIVATED`). Emails are stored lowercased (shared `emailSchema` trims + lowercases) and unique across all orgs. Migration `*_f04_auth`.
- **S2**: `lib/password.ts` (argon2id via `@node-rs/argon2` — prebuilt binaries, no install scripts; OWASP params 19 MiB / t=2 / p=1), `lib/tokens.ts` (32-byte base64url tokens, stored as SHA-256 hashes), `lib/jwt.ts` (`jose`, HS256, iss/aud checked, payload `sub/org/role` only — no PII). New env: `JWT_ACCESS_SECRET` (required, ≥32 chars), TTLs, `COOKIE_DOMAIN`, `COOKIE_SECURE`, `WEB_APP_URL`, auth rate-limit settings, SMTP settings (now validated; were only documented).
- **S3**: cookies `aii_access` (JWT, `Path=/`, 15 min), `aii_refresh` (`Path=/api/v1/auth`, 7 days) and `aii_session` (non-secret hint, `Path=/`, 7 days — lets the web proxy redirect without seeing the narrow-path refresh cookie). All httpOnly + SameSite=Lax; Secure in production. Login runs a dummy argon2 verify for unknown emails (no timing enumeration) and returns one generic 401 for unknown email / wrong password / deactivated user. **Signup** necessarily reveals an already-registered email (409); it is rate limited. `requireAuth` re-reads role + status from the DB on every request, so role changes and deactivation apply immediately (one indexed lookup per request).
- **S4**: refresh rotates within the family atomically; presenting a rotated token again revokes the whole family — except within a 10 s grace window while the family still has a live token (two tabs refreshing at once). Failed refresh leaves cookies untouched (clearing could sign out a tab that just won the race). Logout is idempotent and works with an expired access token (uses the refresh cookie). Refresh lifetime slides on rotation.
- **S5**: `middleware/auth.ts` — `createAuthMiddleware(authService)` → `requireAuth`, `requireRole(...)`; `req.user` / `req.orgId` typed in `src/types/express.d.ts`; `getAuth(req)` returns `{ user, scope }`.
- **S6**: `lib/tenant.ts` — `TenantScope` + `scoped(scope, where)`; repositories take the scope first and use `findFirst`/`updateMany` with `scoped()`. Cross-tenant ids return 404 (not 403). Identity lookups in `auth.repository` (by email/token/id-from-JWT) are deliberately unscoped and documented as such. Verified by mutation: removing `orgId` from `scoped()` fails the cross-tenant test.
- **S7**: reset links `${WEB_APP_URL}/reset-password?token=…`, valid 60 min, single use (guarded against concurrent use), only the latest link works, success revokes all sessions. `forgot-password` always returns 204 and sends the email without awaiting it (SMTP latency would reveal registered emails). Email via `lib/mailer.ts` (nodemailer → Mailpit locally; provider for deployed envs still open, §8).
- **S8**: endpoints as §5.2 plus `GET /org/invites` (pending list) and `DELETE /org/invites/:id` (revoke) for the team page. Invites last 7 days; re-inviting an email replaces the pending invite; inviting an existing account → 409; accepting creates the user with the invite's role and signs them in. Admins cannot change their own role/status (guarantees ≥1 active admin). Deactivation revokes all the user's refresh tokens. Invite email send failure → 503 (invite kept; re-invite to resend).
- **S9**: own `RedisRateLimitStore` (ioredis `MULTI INCR/PTTL`) instead of `rate-limit-redis`, which loads a Lua script at construction and fails while Redis is connecting (our client disables the offline queue). Login: failed attempts only, 5 per email (keyed by a hash — no emails in Redis) and 20 per IP per 15 min; signup / forgot / reset / accept-invite: 30 per IP per 15 min. Fails open (logged) if Redis is down.
- **Tests**: Testcontainers integration project `api-int` (`*.int.test.ts`; built here as F13-S2/S3/S4) — 40 tests across auth, password reset, rate limiting, roles, tenant isolation, invites; plus unit tests for services, JWT/password/token helpers, middleware and tenant scoping. Requires Docker for `pnpm test`.
- **S10**: pages `/login` (honours `?next=`, only in-app paths — open-redirect guard), `/signup`, `/forgot-password`, `/reset-password?token=`, `/accept-invite?token=` (both `noindex` + `referrer: no-referrer` so the token never leaks via Referer). Forms use the shared Zod schemas (reset adds a UI-only "confirm" check). Recruiter top bar: account menu (name, email, role, org, sign out). `/settings/team` was added to §5.3's page list for S12.
- **S11**: **deviation** — `src/proxy.ts`, not `middleware.ts` (renamed in Next 16). It only checks the `aii_session` hint cookie (cheap, no API call) and redirects to `/login?next=…`; the API stays the authority. Silent refresh lives in `lib/api/client.ts`: a 401 in the browser triggers one single-flight `POST /auth/refresh` and one retry — the retry happens even if this tab's refresh lost the race to another tab. Auth calls opt out (`skipAuthRefresh`). If a query still gets 401, the QueryCache sends the user to `/login?next=`. Cookies are shared across ports on localhost; deployed envs need `COOKIE_DOMAIN` (F14).
- **S12**: `/settings/team` (admin only; others see a notice, and the "Team" nav link is hidden for non-admins): invite form (email + role), pending invites with revoke, members table with role select, deactivate (confirm dialog) / reactivate, pagination; own row is locked.
- **Email fix (found in browser testing)**: nodemailer resolves hostnames with its own DNS queries, not the OS resolver; on this Windows machine network DNS never answers for `localhost`, so sends hung for 2 min and then failed. `lib/mailer.ts` now connects to `127.0.0.1` for `localhost` (TLS still verifies the configured name) and uses 10–20 s SMTP timeouts. Mail-failure logs carry only the error name + code (nodemailer messages can contain addresses).
- **Verification**: full journey in headless Chrome against the dev servers + Mailpit — signed-out redirect, signup (shared-schema errors), team invite → email → accept as Viewer (Team link hidden, admin-only notice), sign out/in with `?next`, generic wrong-password error, forgot → email → reset (confirm mismatch, old sessions revoked), login with the new password, and access-token loss recovered by silent refresh — 26/26 checks.
