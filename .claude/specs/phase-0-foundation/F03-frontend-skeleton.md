# F03 — Frontend Skeleton (Next.js)

| Field | Value |
|---|---|
| Status | Done |
| Phase | 0 — Foundation |
| Depends on | F01 |

## 1. Overview
Next.js (App Router) + TypeScript app with design system, layouts for the three audiences
(public, recruiter, candidate), a typed API client for the Express backend, and data-fetching conventions.

## 2. Goals
- Consistent UI kit and layouts from day one.
- One typed API client — no ad-hoc `fetch` calls scattered in components.
- Clear server vs client component boundaries.

## 3. Out of scope
- Auth flows (F04), feature pages (F05+).

## 4. User stories
- As a **developer**, I want ready layouts and UI primitives so feature pages are fast to build.
- As a **user**, I want the app to look consistent and work on mobile.

## 5. Design

### 5.1 Folder layout (`apps/web/src`)
```
app/
  (public)/        landing, login, signup
  (recruiter)/     dashboard, jobs, candidates, reports  — protected
  (candidate)/     interview/[token]                     — token-gated
  layout.tsx, error.tsx, not-found.tsx
components/ui/     shadcn/ui primitives
components/        shared composite components
lib/api/           typed API client + endpoint functions
lib/hooks/         TanStack Query hooks
lib/utils/
```

### 5.2 Stack
| Concern | Choice |
|---|---|
| Styling | Tailwind CSS + shadcn/ui |
| Server state | TanStack Query (client) / server components for initial loads |
| Forms | React Hook Form + Zod resolver (schemas from `packages/shared`) |
| Icons | lucide-react |
| Toasts | sonner |

### 5.3 Key rules
- Backend base URL from `NEXT_PUBLIC_API_URL`; no secrets in `NEXT_PUBLIC_*`.
- Each route segment has `loading.tsx` and `error.tsx`.
- The LLM is **never** called from the frontend.

## 6. Implementation steps
- [x] **S1 — Create app**: Next.js App Router + TS + ESLint inside `apps/web`, wired to workspace configs. _Check:_ `pnpm --filter web dev` renders home.
- [x] **S2 — Tailwind + shadcn/ui**: theme tokens, light/dark mode, base components (Button, Input, Card, Dialog, Table, Badge, Skeleton). _Check:_ sample page shows all primitives.
- [x] **S3 — Route groups & layouts**: `(public)`, `(recruiter)` with sidebar/topbar, `(candidate)` minimal focus layout. _Check:_ navigate between placeholder pages.
- [x] **S4 — API client**: fetch wrapper (base URL, JSON, credentials, error mapping to typed `ApiError`), typed by shared schemas. _Check:_ calls `/health/live` and renders result.
- [x] **S5 — TanStack Query setup**: provider, default options, query-key conventions. _Check:_ query devtools in dev.
- [x] **S6 — Form pattern**: reusable form field components with RHF + Zod. _Check:_ sample form shows validation errors from shared schema.
- [x] **S7 — Global states**: `loading`, `error`, `not-found`, empty-state component, toast provider. _Check:_ forced error shows error boundary.
- [x] **S8 — Env validation**: validate public env at build time. _Check:_ missing `NEXT_PUBLIC_API_URL` fails build.

## 7. Acceptance criteria
- [x] Three layouts render and are responsive (≥ 360px width).
- [x] API client returns typed data and typed errors.
- [x] Lint, typecheck, build pass.

## 8. Open questions
- Brand / design assets (logo, colours) — placeholder theme until provided.

## 9. Implementation notes (deviations & decisions)
- **S1**: the app shell (Next.js 16.4, React 19.3, App Router, `src/` layout) was created in F01-S4; S1 wired it to the workspace configs. ESLint uses a new shared preset `@aiinterviewer/config/eslint/next` = base rules + `eslint-config-next/core-web-vitals` (Next, React, hooks, jsx-a11y). Next's config swaps in its own parser, so the preset restores `typescript-eslint`'s parser (needed by the base TS rules). `next lint` no longer exists in Next 16 — the `lint` script runs `eslint .`.
- pnpm build approval added for `unrs-resolver` (native module resolver used by Next's import rules).
- **S2**: Tailwind CSS v4 (CSS-first config via `@tailwindcss/postcss`; no `tailwind.config`) + shadcn/ui "new-york" style. Components were written from the shadcn templates rather than via the interactive CLI; `components.json` is in place so `pnpm dlx shadcn add <name>` works for future primitives. Uses the unified `radix-ui` package. Theme tokens live in `src/app/globals.css` (placeholder neutral palette with an indigo primary, plus `success`/`warning` tokens for interview status badges). Light/dark/system via `next-themes` (`.dark` class) with a `ThemeToggle`. `cn()` lives in `lib/utils/index.ts`. The sample page is `/ui-kit` (developer showcase, not in product nav).
- **S3**: `(public)` = header + footer, routes `/`, `/login`, `/signup` (the old root `app/page.tsx` moved to `(public)/page.tsx`). `(recruiter)` = sidebar (md+) / slide-out `Sheet` (mobile, closes on navigation) + top bar, routes `/dashboard`, `/jobs`, `/candidates`, `/reports` — open until F04 adds auth. `(candidate)` = minimal header, no navigation, `/interview/[token]`; the token is never rendered and the page is `noindex`. Added `Sheet` primitive, `Logo` and `PlaceholderPage` components. `/ui-kit` stays outside the groups. Verified at 360px width.
- **S4**: `lib/api/client.ts` `apiRequest(path, { schema, method, body, query, signal, acceptStatuses })` — JSON in/out, `credentials: 'include'`, `cache: 'no-store'`, success body validated by the shared Zod schema (return type inferred from it). Every failure throws `ApiError { status, code, message, details?, requestId? }`: the API error envelope is mapped as-is (unknown codes kept); non-envelope errors get a status-derived code; client-only codes `NETWORK_ERROR` (status 0) and `INVALID_RESPONSE`; aborts are rethrown untouched. `acceptStatuses` lets `/health/ready` return its report on 503. Endpoint functions live per resource (`lib/api/health.ts`). Check: `ApiStatusCard` (server component, `connection()` so it's never prerendered) on `/dashboard` shows live/ready status, and shows `NETWORK_ERROR` when the API is down. Added `zod` + Vitest to `apps/web` (Node preset, `@/` alias) with 11 client unit tests; jsdom/RTL comes in F13-S5. Local dev needs `apps/web/.env.local` (copy of `.env.example`) until S8 adds validation.
- **S5**: `@tanstack/react-query` v5. `QueryProvider` (root layout, one client per browser session via `useState`) + `ReactQueryDevtools` in development only. Defaults in `lib/hooks/query-client.ts`: `staleTime` 30s; queries retry at most twice and only for `NETWORK_ERROR`/429/5xx `ApiError`s; mutations never retry. Key factory `lib/hooks/query-keys.ts` (`[resource, scope, ...params]`). Check: `BrowserApiCheck` on `/dashboard` calls `/health/live` from the browser (proves CORS + credentials), devtools button visible in dev.
- **S6**: shadcn `Form` primitives (`components/ui/form.tsx`, `label.tsx`) + reusable `components/form/text-field.tsx`; rules always come from the shared Zod schema via `zodResolver` (`@hookform/resolvers` v6, Zod 4). `lib/api/form-errors.ts` maps API `VALIDATION_ERROR` body issues onto form fields (`applyServerFieldErrors`). Check: sample form on `/ui-kit` uses the shared `pingEchoRequestSchema`, shows the client-side error on empty submit and posts to `POST /api/v1/ping/echo` through a mutation + toast. More field types (textarea, select, …) get added when the first feature needs them.
- **S7**: root `loading.tsx`, `error.tsx`, `global-error.tsx` (self-contained document, no app styles), `not-found.tsx`; each route group has its own `loading.tsx` + `error.tsx` (candidate error never shows technical detail or a "home" link). Shared `ErrorState` (generic text + Next's error digest as reference; Next 16 boundary props are `{ error: unknown, retry }`), `EmptyState`, `PageLoading`. Toasts via `sonner` (`components/ui/sonner.tsx`, theme-aware). Check: "Throw a render error" on `/ui-kit` shows the boundary and "Try again" recovers. Error reporting service deferred to F12/F14.
- **S8**: `src/env.ts` validates public env with Zod (`NEXT_PUBLIC_API_URL` must be an http(s) URL); called from `next.config.ts`, so both `next dev` and `next build` fail fast with a readable message. Check: build with `NEXT_PUBLIC_API_URL` empty or `not-a-url` fails. `turbo.json` build inputs now include `.env*.local` so changing local env invalidates the cached build.
- **Fix (after S8)**: "Runtime AbortError: signal is aborted without reason" in the dev overlay. Cause: when TanStack Query cancels a request (React Strict Mode effect re-run in dev; Next 16 hiding a cached page on navigation), it aborts `fetch`; browser extensions that wrap `window.fetch` (seen with Bitdefender) leave that aborted promise unhandled. `apiRequest` therefore no longer passes `signal` to `fetch`: it rejects with `signal.reason` as soon as the signal aborts and abandons the in-flight request (`abandonOnAbort`). Reproduced with a simulated fetch wrapper + delayed response; clean after the fix.
