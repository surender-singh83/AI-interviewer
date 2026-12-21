# Rate limits (F12-S10)

All limits answer `429` with the standard error envelope and `RateLimit` headers (draft-8).
Redis-backed limits are shared by every API instance and fail open (logged) if Redis is down, so
an outage never locks people out. Window and maximum are environment variables (defaults below).

| Scope                  | Routes (under `/api/v1`)                                                  | Key                                        | Default                              | Variables                                          |
| ---------------------- | ------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------ | -------------------------------------------------- |
| Global                 | everything except `/health`                                               | IP (in-memory)                             | 300 / min                            | `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`           |
| Login failures         | `POST /auth/login`                                                        | email (hashed)                             | 5 failed / 15 min                    | `AUTH_RATE_LIMIT_MAX_FAILED_LOGINS`                |
| Login failures         | `POST /auth/login`                                                        | IP                                         | 20 failed / 15 min                   | 4 × the above                                      |
| Other auth             | signup, refresh, forgot/reset password, accept staff invite               | IP                                         | 30 / 15 min                          | `AUTH_RATE_LIMIT_MAX`                              |
| Candidate invite links | `/public/*`                                                               | IP                                         | 120 / 15 min                         | `CANDIDATE_RATE_LIMIT_MAX`                         |
| Signed file links      | `GET /files/:token`                                                       | IP                                         | 120 / 15 min                         | `CANDIDATE_RATE_LIMIT_MAX`                         |
| AI calls               | template generate, question regenerate, extract skills, evaluation re-run | staff user                                 | 30 / 10 min                          | `AI_RATE_LIMIT_MAX`, `COSTLY_RATE_LIMIT_WINDOW_MS` |
| Exports                | report PDF, candidate data export                                         | staff user                                 | 60 / 10 min                          | `EXPORT_RATE_LIMIT_MAX`                            |
| Live interview         | `POST /session/start`, `POST /session/messages`                           | candidate session (hashed cookie), else IP | 120 / 10 min                         | `SESSION_MESSAGE_RATE_LIMIT_MAX`                   |
| LLM spend              | every model call                                                          | organisation                               | monthly token budget (0 = unlimited) | `LLM_ORG_MONTHLY_TOKEN_BUDGET` (F07)               |

Body limits: 100 kB JSON by default (`BODY_LIMIT`); larger, route-specific limits for template
edits, answers and review notes; uploads 5–10 MB by type.

The table of costly routes lives in code (`middleware/costly-limits.ts`, `COSTLY_ROUTES`); the
integration test `costly-limits.int.test.ts` checks per-user and per-session behaviour.
