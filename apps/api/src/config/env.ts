import { z } from 'zod';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const corsOrigins = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.url({ protocol: /^https?$/, error: 'must be an http(s) origin' })).min(1));

/**
 * Every environment variable the API reads. Document each one in apps/api/.env.example.
 * Secrets are never given defaults.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),

  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgresql:// URL' }),
  // Connections per API process (pg pool). Keep instances × pool below the database's limit.
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  REDIS_URL: z.url({ protocol: /^rediss?$/, error: 'must be a redis:// or rediss:// URL' }),

  CORS_ORIGINS: corsOrigins.default(['http://localhost:3000']),
  BODY_LIMIT: z
    .string()
    .regex(/^\d+(b|kb|mb)$/i, 'must look like 100kb or 1mb')
    .default('100kb'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  // Number of reverse-proxy hops to trust for client IPs (0 locally; set per environment in F14).
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

  // --- Auth (F04) ---
  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  // Shared parent domain when web and API live on different subdomains (e.g. .example.com).
  COOKIE_DOMAIN: z.string().min(1).optional(),
  // Defaults to true in production. Browsers accept Secure cookies on http://localhost.
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  // Base URL of the web app, used in email links.
  WEB_APP_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60_000),
  AUTH_RATE_LIMIT_MAX_FAILED_LOGINS: z.coerce.number().int().positive().default(5),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),

  // --- File storage (F05) ---
  // Local-disk root for uploads (relative to apps/api). Cloud storage arrives with F14.
  STORAGE_LOCAL_DIR: z.string().min(1).default('storage'),
  // F12-S7: optional ClamAV daemon for upload scanning. Unset = built-in checks only.
  CLAMAV_HOST: z.string().min(1).optional(),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),

  // --- Candidate interviews (F06) ---
  // Lifetime of an interview invite link, and of the candidate session issued after consent.
  CANDIDATE_INVITE_TTL_DAYS: z.coerce.number().int().min(1).max(60).default(7),
  CANDIDATE_SESSION_TTL_MINUTES: z.coerce.number().int().min(15).max(1440).default(240),
  // Requests per IP per auth rate-limit window on candidate invite routes. Higher than staff auth
  // limits: many candidates may share one office or campus IP.
  CANDIDATE_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  // F12-S10: costly endpoints, per COSTLY_RATE_LIMIT_WINDOW_MS. AI calls and big exports per staff
  // user; live-interview starts and answers per candidate session.
  COSTLY_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(600_000),
  AI_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  EXPORT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  SESSION_MESSAGE_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),

  // --- LLM (F07) ---
  // Secret. Unset = AI features are off (calls fail with a clear 503); tests use the fake LLM.
  ANTHROPIC_API_KEY: z
    .string()
    .optional()
    .transform((v) => v?.trim() || undefined),
  // 'demo' answers every AI feature with canned, offline replies so the app can be clicked through
  // locally without a key. 'github' uses GitHub Models (OpenAI-style API) as a development
  // stand-in until a Claude API key is available. Both are refused when NODE_ENV=production.
  LLM_PROVIDER: z.enum(['anthropic', 'github', 'demo']).default('anthropic'),
  // Secret. GitHub token with the `models:read` permission, used when LLM_PROVIDER=github.
  GITHUB_MODELS_TOKEN: z
    .string()
    .optional()
    .transform((v) => v?.trim() || undefined),
  GITHUB_MODELS_BASE_URL: z.string().url().default('https://models.github.ai/inference'),
  // Simulated model latency of the demo provider (0 for load tests of the app's own overhead).
  LLM_DEMO_DELAY_MS: z.coerce.number().int().min(0).max(10_000).default(1_500),
  // Model id per use case. Unset = the provider's default (`defaultLlmModels` in config/index.ts).
  LLM_MODEL_INTERVIEWER: z.string().min(1).optional(),
  LLM_MODEL_GENERATION: z.string().min(1).optional(),
  LLM_MODEL_EVALUATION: z.string().min(1).optional(),
  LLM_MODEL_CLASSIFICATION: z.string().min(1).optional(),
  // Per-attempt timeout and retries (with exponential backoff) on 429 / 5xx / network errors.
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(60_000),
  LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  // Monthly input+output tokens per organisation; 0 = unlimited. Warn at the given fraction.
  LLM_ORG_MONTHLY_TOKEN_BUDGET: z.coerce.number().int().min(0).default(0),
  LLM_BUDGET_WARN_RATIO: z.coerce.number().gt(0).max(1).default(0.8),

  // --- Background jobs (F08) ---
  // Run BullMQ workers inside the API process. Turn off where a separate worker process runs them.
  WORKERS_ENABLED: z.enum(['true', 'false']).default('true'),
  // F12-S8: when the nightly retention purge runs (cron, UTC).
  RETENTION_CRON: z
    .string()
    .regex(/^\S+( \S+){4,5}$/, 'Use a cron pattern such as "0 3 * * *"')
    .default('0 3 * * *'),
  // Interview plans generated in parallel per process (each is one long LLM call).
  TEMPLATE_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),
  // Evaluations (F10) make several model calls each; keep this low to respect rate limits.
  EVALUATION_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),

  // --- Live interview timing (F09) ---
  // How often the timer job checks running interviews (warnings, inactivity, time up).
  SESSION_TIMER_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(300).default(15),
  // No candidate activity for this long → PAUSED (clock stops); for this long → ABANDONED.
  SESSION_PAUSE_AFTER_INACTIVE_MINUTES: z.coerce.number().int().min(1).max(120).default(10),
  SESSION_ABANDON_AFTER_INACTIVE_MINUTES: z.coerce.number().int().min(2).max(1440).default(30),
  // Remaining-time warnings in minutes, comma-separated.
  SESSION_TIME_WARNING_MINUTES: z
    .string()
    .transform((value) =>
      value
        .split(',')
        .map((minutes) => minutes.trim())
        .filter(Boolean)
        .map(Number),
    )
    .pipe(z.array(z.number().int().min(1).max(60)).max(5))
    .default([5, 1]),
  // Extra seconds after the duration so a candidate mid-answer can still submit.
  SESSION_TIME_UP_GRACE_SECONDS: z.coerce.number().int().min(0).max(300).default(30),
  // Follow-up questions allowed per planned question (when the job allows follow-ups).
  SESSION_MAX_FOLLOW_UPS: z.coerce.number().int().min(0).max(5).default(2),
  // A browser tab holds the interview this long after its last request or heartbeat (S8).
  SESSION_CONNECTION_TTL_SECONDS: z.coerce.number().int().min(10).max(600).default(45),

  // --- Email ---
  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  SMTP_SECURE: z.enum(['true', 'false']).default('false'),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(3).default('AI Interviewer <no-reply@example.com>'),
});

export type Env = z.infer<typeof envSchema>;
