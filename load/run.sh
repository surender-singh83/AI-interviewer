#!/usr/bin/env bash
# F13-S10 — k6 smoke load test: 50 concurrent interviews against a running API (demo AI).
# Start the API first with load-test settings (all virtual users share one IP):
#   LLM_PROVIDER=demo LLM_DEMO_DELAY_MS=0 RATE_LIMIT_MAX=100000 CANDIDATE_RATE_LIMIT_MAX=100000 \
#   DATABASE_POOL_MAX=30 pnpm --filter api exec tsx src/server.ts
set -euo pipefail
cd "$(dirname "$0")"
COUNT="${1:-50}"
node prepare.mjs "$COUNT"
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/load:ro" -w /load \
  -e API_URL="${K6_API_URL:-http://host.docker.internal:4000}" \
  grafana/k6:latest run --summary-trend-stats "avg,med,p(95),max" interview-sessions.js
