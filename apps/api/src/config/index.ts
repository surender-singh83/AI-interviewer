import { envSchema, type LOG_LEVELS } from './env';

export type LlmProviderName = 'anthropic' | 'github' | 'demo';
type LlmModels = AppConfig['llm']['models'];

/** Model ids used when LLM_MODEL_* is unset (CLAUDE.md, LLM rules). */
export function defaultLlmModels(provider: LlmProviderName): LlmModels {
  if (provider === 'github') {
    return {
      interviewer: 'openai/gpt-4.1',
      generation: 'openai/gpt-4.1',
      evaluation: 'openai/gpt-4.1',
      classification: 'openai/gpt-4.1-mini',
    };
  }
  return {
    interviewer: 'claude-sonnet-5-5',
    generation: 'claude-sonnet-5-5',
    evaluation: 'claude-opus-5-5',
    classification: 'claude-haiku-5-5',
  };
}

/** LLM_MODEL_* overrides on top of the provider's defaults. */
export function resolveLlmModels(
  provider: LlmProviderName,
  env: {
    LLM_MODEL_INTERVIEWER?: string;
    LLM_MODEL_GENERATION?: string;
    LLM_MODEL_EVALUATION?: string;
    LLM_MODEL_CLASSIFICATION?: string;
  },
): LlmModels {
  const d = defaultLlmModels(provider);
  return {
    interviewer: env.LLM_MODEL_INTERVIEWER ?? d.interviewer,
    generation: env.LLM_MODEL_GENERATION ?? d.generation,
    evaluation: env.LLM_MODEL_EVALUATION ?? d.evaluation,
    classification: env.LLM_MODEL_CLASSIFICATION ?? d.classification,
  };
}

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  logLevel: (typeof LOG_LEVELS)[number];
  databaseUrl: string;
  databasePoolMax?: number;
  redisUrl: string;
  corsOrigins: string[];
  bodyLimit: string;
  costlyRateLimit: {
    windowMs: number;
    aiMax: number;
    exportMax: number;
    sessionMessagesMax: number;
  };
  rateLimit: { windowMs: number; max: number };
  trustProxy: number;
  shutdownTimeoutMs: number;
  /** OpenAPI UI at /docs — never exposed in production. */
  docsEnabled: boolean;
  auth: {
    jwtAccessSecret: string;
    accessTokenTtlSeconds: number;
    refreshTokenTtlDays: number;
    cookieDomain?: string;
    cookieSecure: boolean;
    rateLimit: { windowMs: number; maxFailedLogins: number; max: number };
  };
  webAppUrl: string;
  storage: { localDir: string; clamav: { host: string; port: number } | null };
  candidates: { inviteTtlDays: number; sessionTtlMinutes: number; rateLimitMax: number };
  llm: {
    /**
     * 'demo' = canned offline replies for local click-through; 'github' = GitHub Models as a
     * development stand-in for the Claude API. Neither is allowed in production.
     */
    provider: LlmProviderName;
    /** Simulated latency of the demo provider. */
    demoDelayMs?: number;
    /** Claude API key (provider 'anthropic'). */
    apiKey?: string;
    /** GitHub Models token and endpoint (provider 'github'). */
    github?: { token?: string; baseUrl: string };
    models: { interviewer: string; generation: string; evaluation: string; classification: string };
    timeoutMs: number;
    maxRetries: number;
    /** Monthly input+output tokens per organisation; 0 = unlimited. */
    orgMonthlyTokenBudget: number;
    budgetWarnRatio: number;
  };
  workers: {
    enabled: boolean;
    templateConcurrency: number;
    evaluationConcurrency: number;
    retentionCron: string;
  };
  /** Live interview rules (F09-S7); other orchestrator settings keep their defaults. */
  sessions: {
    timerIntervalSeconds: number;
    pauseAfterInactiveSeconds: number;
    abandonAfterInactiveSeconds: number;
    /** Distinct, largest first. */
    timeWarningMinutes: number[];
    timeUpGraceSeconds: number;
    maxFollowUpsPerQuestion: number;
    /** How long a browser tab keeps the interview after its last request or heartbeat. */
    connectionTtlSeconds: number;
  };
  email: {
    smtpHost: string;
    smtpPort: number;
    smtpSecure: boolean;
    smtpUser?: string;
    smtpPass?: string;
    from: string;
  };
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(
      `Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}\n` +
        'See apps/api/.env.example for every supported variable.',
    );
    this.name = 'ConfigError';
  }
}

/** Validates the environment and returns a typed config. Throws ConfigError listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const key = issue.path.join('.');
      // Report the variable name only — never echo values, they may be secrets.
      return env[key] === undefined ? `${key} is required` : `${key} ${issue.message}`;
    });
    throw new ConfigError(problems);
  }

  const e = result.data;
  if (e.NODE_ENV === 'production' && e.LLM_PROVIDER !== 'anthropic') {
    throw new ConfigError([
      `LLM_PROVIDER ${e.LLM_PROVIDER} is for local development only, not production`,
    ]);
  }
  if (e.SESSION_ABANDON_AFTER_INACTIVE_MINUTES <= e.SESSION_PAUSE_AFTER_INACTIVE_MINUTES) {
    throw new ConfigError([
      'SESSION_ABANDON_AFTER_INACTIVE_MINUTES must be greater than SESSION_PAUSE_AFTER_INACTIVE_MINUTES',
    ]);
  }
  return {
    nodeEnv: e.NODE_ENV,
    isProduction: e.NODE_ENV === 'production',
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    databasePoolMax: e.DATABASE_POOL_MAX,
    redisUrl: e.REDIS_URL,
    corsOrigins: e.CORS_ORIGINS,
    bodyLimit: e.BODY_LIMIT,
    costlyRateLimit: {
      windowMs: e.COSTLY_RATE_LIMIT_WINDOW_MS,
      aiMax: e.AI_RATE_LIMIT_MAX,
      exportMax: e.EXPORT_RATE_LIMIT_MAX,
      sessionMessagesMax: e.SESSION_MESSAGE_RATE_LIMIT_MAX,
    },
    rateLimit: { windowMs: e.RATE_LIMIT_WINDOW_MS, max: e.RATE_LIMIT_MAX },
    trustProxy: e.TRUST_PROXY,
    shutdownTimeoutMs: e.SHUTDOWN_TIMEOUT_MS,
    docsEnabled: e.NODE_ENV !== 'production',
    auth: {
      jwtAccessSecret: e.JWT_ACCESS_SECRET,
      accessTokenTtlSeconds: e.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlDays: e.REFRESH_TOKEN_TTL_DAYS,
      cookieDomain: e.COOKIE_DOMAIN,
      cookieSecure:
        e.COOKIE_SECURE === undefined ? e.NODE_ENV === 'production' : e.COOKIE_SECURE === 'true',
      rateLimit: {
        windowMs: e.AUTH_RATE_LIMIT_WINDOW_MS,
        maxFailedLogins: e.AUTH_RATE_LIMIT_MAX_FAILED_LOGINS,
        max: e.AUTH_RATE_LIMIT_MAX,
      },
    },
    webAppUrl: e.WEB_APP_URL.replace(/\/+$/, ''),
    storage: {
      localDir: e.STORAGE_LOCAL_DIR,
      clamav: e.CLAMAV_HOST ? { host: e.CLAMAV_HOST, port: e.CLAMAV_PORT } : null,
    },
    candidates: {
      inviteTtlDays: e.CANDIDATE_INVITE_TTL_DAYS,
      sessionTtlMinutes: e.CANDIDATE_SESSION_TTL_MINUTES,
      rateLimitMax: e.CANDIDATE_RATE_LIMIT_MAX,
    },
    llm: {
      provider: e.LLM_PROVIDER,
      demoDelayMs: e.LLM_DEMO_DELAY_MS,
      apiKey: e.ANTHROPIC_API_KEY,
      github: { token: e.GITHUB_MODELS_TOKEN, baseUrl: e.GITHUB_MODELS_BASE_URL },
      models: resolveLlmModels(e.LLM_PROVIDER, e),
      timeoutMs: e.LLM_TIMEOUT_MS,
      maxRetries: e.LLM_MAX_RETRIES,
      orgMonthlyTokenBudget: e.LLM_ORG_MONTHLY_TOKEN_BUDGET,
      budgetWarnRatio: e.LLM_BUDGET_WARN_RATIO,
    },
    workers: {
      enabled: e.WORKERS_ENABLED === 'true',
      retentionCron: e.RETENTION_CRON,
      templateConcurrency: e.TEMPLATE_WORKER_CONCURRENCY,
      evaluationConcurrency: e.EVALUATION_WORKER_CONCURRENCY,
    },
    sessions: {
      timerIntervalSeconds: e.SESSION_TIMER_INTERVAL_SECONDS,
      pauseAfterInactiveSeconds: e.SESSION_PAUSE_AFTER_INACTIVE_MINUTES * 60,
      abandonAfterInactiveSeconds: e.SESSION_ABANDON_AFTER_INACTIVE_MINUTES * 60,
      timeWarningMinutes: [...new Set(e.SESSION_TIME_WARNING_MINUTES)].sort((a, b) => b - a),
      timeUpGraceSeconds: e.SESSION_TIME_UP_GRACE_SECONDS,
      maxFollowUpsPerQuestion: e.SESSION_MAX_FOLLOW_UPS,
      connectionTtlSeconds: e.SESSION_CONNECTION_TTL_SECONDS,
    },
    email: {
      smtpHost: e.SMTP_HOST,
      smtpPort: e.SMTP_PORT,
      smtpSecure: e.SMTP_SECURE === 'true',
      smtpUser: e.SMTP_USER,
      smtpPass: e.SMTP_PASS,
      from: e.EMAIL_FROM,
    },
  };
}
