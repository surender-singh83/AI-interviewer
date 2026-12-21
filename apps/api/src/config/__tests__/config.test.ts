import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from '..';

const validEnv = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5433/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'test-secret-that-is-at-least-32-chars-long', // gitleaks:allow (test-only value)
};

describe('loadConfig', () => {
  it('applies defaults for optional variables', () => {
    const config = loadConfig(validEnv);
    expect(config).toMatchObject({
      nodeEnv: 'development',
      port: 4000,
      logLevel: 'info',
      corsOrigins: ['http://localhost:3000'],
      bodyLimit: '100kb',
      rateLimit: { windowMs: 60_000, max: 300 },
      docsEnabled: true,
    });
  });

  it('parses comma-separated CORS origins and numeric strings', () => {
    const config = loadConfig({
      ...validEnv,
      PORT: '8080',
      CORS_ORIGINS: 'http://localhost:3000, https://app.example.com',
    });
    expect(config.port).toBe(8080);
    expect(config.corsOrigins).toEqual(['http://localhost:3000', 'https://app.example.com']);
  });

  it('defaults the live interview timing rules (F09-S7)', () => {
    expect(loadConfig(validEnv).sessions).toEqual({
      timerIntervalSeconds: 15,
      pauseAfterInactiveSeconds: 600,
      abandonAfterInactiveSeconds: 1_800,
      timeWarningMinutes: [5, 1],
      timeUpGraceSeconds: 30,
      maxFollowUpsPerQuestion: 2,
      connectionTtlSeconds: 45,
    });
  });

  it('parses the interview timing variables; warnings are de-duplicated, largest first', () => {
    const config = loadConfig({
      ...validEnv,
      SESSION_TIMER_INTERVAL_SECONDS: '30',
      SESSION_PAUSE_AFTER_INACTIVE_MINUTES: '5',
      SESSION_ABANDON_AFTER_INACTIVE_MINUTES: '20',
      SESSION_TIME_WARNING_MINUTES: '1, 10,5,1',
      SESSION_TIME_UP_GRACE_SECONDS: '0',
      SESSION_MAX_FOLLOW_UPS: '0',
      SESSION_CONNECTION_TTL_SECONDS: '20',
    });
    expect(config.sessions).toEqual({
      timerIntervalSeconds: 30,
      pauseAfterInactiveSeconds: 300,
      abandonAfterInactiveSeconds: 1_200,
      timeWarningMinutes: [10, 5, 1],
      timeUpGraceSeconds: 0,
      maxFollowUpsPerQuestion: 0,
      connectionTtlSeconds: 20,
    });
  });

  it('rejects invalid interview timing: abandon not after pause, bad warning list', () => {
    expect(() =>
      loadConfig({
        ...validEnv,
        SESSION_PAUSE_AFTER_INACTIVE_MINUTES: '30',
        SESSION_ABANDON_AFTER_INACTIVE_MINUTES: '30',
      }),
    ).toThrow(/ABANDON_AFTER_INACTIVE_MINUTES must be greater/);
    expect(() => loadConfig({ ...validEnv, SESSION_TIME_WARNING_MINUTES: '5,soon' })).toThrow(
      /SESSION_TIME_WARNING_MINUTES/,
    );
    expect(() => loadConfig({ ...validEnv, SESSION_TIMER_INTERVAL_SECONDS: '1' })).toThrow(
      /SESSION_TIMER_INTERVAL_SECONDS/,
    );
  });

  it('disables API docs in production', () => {
    expect(loadConfig({ ...validEnv, NODE_ENV: 'production' }).docsEnabled).toBe(false);
  });

  it('allows the GitHub Models provider locally, with its own model defaults', () => {
    const config = loadConfig({
      ...validEnv,
      LLM_PROVIDER: 'github',
      GITHUB_MODELS_TOKEN: ' test-token ',
      LLM_MODEL_EVALUATION: 'openai/gpt-5',
    });
    expect(config.llm.provider).toBe('github');
    expect(config.llm.github).toEqual({
      token: 'test-token',
      baseUrl: 'https://models.github.ai/inference',
    });
    expect(config.llm.models).toEqual({
      interviewer: 'openai/gpt-4.1',
      generation: 'openai/gpt-4.1',
      evaluation: 'openai/gpt-5',
      classification: 'openai/gpt-4.1-mini',
    });
    expect(loadConfig(validEnv).llm.models.evaluation).toBe('claude-opus-5-5');
    expect(() =>
      loadConfig({ ...validEnv, NODE_ENV: 'production', LLM_PROVIDER: 'github' }),
    ).toThrow(/LLM_PROVIDER github is for local development only/);
  });

  it('allows the demo LLM provider locally but never in production', () => {
    expect(loadConfig(validEnv).llm.provider).toBe('anthropic');
    expect(loadConfig({ ...validEnv, LLM_PROVIDER: 'demo' }).llm.provider).toBe('demo');
    expect(() => loadConfig({ ...validEnv, NODE_ENV: 'production', LLM_PROVIDER: 'demo' })).toThrow(
      /LLM_PROVIDER demo is for local development only/,
    );
  });

  it('lists every missing required variable', () => {
    const error = (() => {
      try {
        loadConfig({});
      } catch (err) {
        return err;
      }
    })();
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).problems).toEqual([
      'DATABASE_URL is required',
      'REDIS_URL is required',
      'JWT_ACCESS_SECRET is required',
    ]);
  });

  it('reports invalid values without echoing them', () => {
    const secretLooking = 'mysql://admin:hunter2@db/x';
    expect(() => loadConfig({ ...validEnv, DATABASE_URL: secretLooking })).toThrow(
      /DATABASE_URL must be a postgresql:\/\/ URL/,
    );
    try {
      loadConfig({ ...validEnv, DATABASE_URL: secretLooking });
    } catch (err) {
      expect((err as Error).message).not.toContain('hunter2');
    }
  });

  it('rejects a CORS origin that is not an http(s) URL', () => {
    expect(() => loadConfig({ ...validEnv, CORS_ORIGINS: 'not-a-url' })).toThrow(ConfigError);
  });

  it('derives auth settings: Secure cookies only in production unless overridden', () => {
    expect(loadConfig(validEnv).auth).toMatchObject({
      accessTokenTtlSeconds: 900,
      refreshTokenTtlDays: 7,
      cookieSecure: false,
    });
    expect(loadConfig({ ...validEnv, NODE_ENV: 'production' }).auth.cookieSecure).toBe(true);
    expect(loadConfig({ ...validEnv, COOKIE_SECURE: 'true' }).auth.cookieSecure).toBe(true);
  });

  it('rejects a short JWT secret without echoing it', () => {
    try {
      loadConfig({ ...validEnv, JWT_ACCESS_SECRET: 'short-secret' });
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain('JWT_ACCESS_SECRET must be at least 32 characters');
      expect((err as Error).message).not.toContain('short-secret');
    }
  });

  it('normalises the web app URL used in email links', () => {
    expect(loadConfig({ ...validEnv, WEB_APP_URL: 'https://app.example.com/' }).webAppUrl).toBe(
      'https://app.example.com',
    );
  });
});
