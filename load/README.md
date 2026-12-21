# Smoke load test (F13-S10)

50 candidates take a full interview at the same moment: open the invite, consent, start, then
answer and read each streamed reply until the interview completes (3 planned questions). The AI
is the demo provider, so the numbers measure the application, not the model. Real-model latency
adds roughly 1–4 s per reply on top (see `interviewer_reply_ms`).

```bash
docker compose up -d                       # Postgres, Redis, Mailpit
LLM_PROVIDER=demo LLM_DEMO_DELAY_MS=0 RATE_LIMIT_MAX=100000 CANDIDATE_RATE_LIMIT_MAX=100000 \
  DATABASE_POOL_MAX=30 pnpm --filter api exec tsx src/server.ts
bash load/run.sh 50                        # prepares 50 invites, then runs k6 in Docker
```

The raised per-IP limits are only for this run: every virtual user shares one IP, which the
production limits (docs/security/rate-limits.md) would otherwise throttle. `prepare.mjs` creates a
fresh demo organisation each time; invite tokens go to `load/.tokens.json` (gitignored).

## Targets (p95) and the 2026-12-16 baseline

Environment: one API process in dev mode (tsx), Windows 11, Postgres and Redis in Docker Desktop,
`DATABASE_POOL_MAX=30`, demo AI without simulated latency. Every run completed all 50 interviews
with 0 failed requests and 650/650 checks passed. The range is over three runs; this machine
varies by up to about 60 % from run to run, so the targets leave headroom and fail only on a real
regression.

| Request                                       | Target p95 | Measured p95 (3 runs) |
| --------------------------------------------- | ---------- | --------------------- |
| Open invite `GET /public/invites/:token`      | < 1000 ms  | 445–696 ms            |
| Consent `POST /public/invites/:token/consent` | < 1000 ms  | 400–635 ms            |
| Start `POST /session/start`                   | < 2500 ms  | 1.33–1.95 s           |
| Answer `POST /session/messages`               | < 2000 ms  | 1.00–1.62 s           |
| Interviewer reply (SSE, whole message)        | < 3000 ms  | 1.54–1.93 s           |
| Failed requests                               | < 1 %      | 0 %                   |

Idle, a single invite request takes 16–45 ms; the p95 above is queuing while 50 requests arrive
in the same instant on one process. With the default pool of 10 connections the API p95 was
1.65 s (1.31 s with 30), so set `DATABASE_POOL_MAX` per instance in deployment. Repeat on
staging (built JS, Linux, several instances) with F14 and tighten the targets from that run.
