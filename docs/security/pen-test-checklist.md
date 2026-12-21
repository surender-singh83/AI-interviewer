# Pen-test checklist (F12-S14)

Run the OWASP ZAP baseline (passive) scan against **staging** before each release, from the
`security` workflow (`workflow_dispatch` with `zap_target`). Rule overrides: `.zap/rules.tsv`
(header rules are FAIL so they cannot regress). Gate: no High alerts open; Mediums are either
fixed or listed below as accepted with an owner.

## Checklist

- [x] ZAP baseline: web app and API (local run 2026-12-16, see results)
- [ ] ZAP baseline on staging (needs F14: no staging yet)
- [x] Dependency scan: `pnpm audit --prod --audit-level=high` clean (body-parser and cross-spawn
      pinned to patched versions via `pnpm-workspace.yaml` overrides)
- [x] Secret scan: gitleaks over the source tree, no findings (one test fixture marked)
- [x] Security headers on API and web (`security.test.ts`, `privacy-lib.test.ts`)
- [x] Tenant isolation over every route (`tenant-isolation.int.test.ts`)
- [x] Upload hardening: renamed executable, EICAR, PDF JavaScript rejected (`files.api.int.test.ts`)
- [x] Rate limits on auth, public and costly routes (`docs/security/rate-limits.md`)
- [ ] Authenticated ZAP full scan / manual test by an external tester (before first customer)

## Results: local baseline, 2026-12-16

Dev servers (`next dev`, API with the demo AI). High: **0**. FAIL rules: **0**.

| Alert                                                             | Risk       | Where                                       | Status                                                                                         |
| ----------------------------------------------------------------- | ---------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Credentials in URL (10024)                                        | Info       | `/login` submitted before JS loads used GET | **Fixed**: auth forms declare `method="post"`; re-scan passes                                  |
| CSP `script-src 'unsafe-inline'` (10055)                          | Medium     | web                                         | **Fixed** 2026-12-16: per-request nonce + `'strict-dynamic'` (`src/proxy.ts`); re-scan pending |
| CSP `'unsafe-eval'`, wildcard `ws:` (10055)                       | Medium     | web, dev only                               | Not sent in production (`security-headers.ts`)                                                 |
| CSP `style-src 'unsafe-inline'` (10055)                           | Medium     | web                                         | Accepted: Tailwind/Radix inline styles                                                         |
| COEP / CORP missing (90004)                                       | Low        | web static chunks                           | Accepted: no cross-origin isolation features used                                              |
| Dangerous JS functions, timestamp, comments (10110, 10096, 10027) | Low / Info | Next.js dev bundles                         | Dev build artefacts; re-check on a production build                                            |
| Storable content (10049)                                          | Info       | API `/health`                               | Expected; data routes send `Cache-Control: private, no-store`                                  |
