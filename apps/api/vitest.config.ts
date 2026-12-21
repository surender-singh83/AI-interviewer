import { nodeTestOptions } from '@aiinterviewer/config/vitest/node';
import { configDefaults, defineConfig } from 'vitest/config';

const INTEGRATION = 'src/**/*.int.test.ts';

export default defineConfig({
  test: {
    // F13-S9 — coverage gate over both projects (unit + integration), run with `pnpm test:coverage`
    // (CI runs it on every PR). Thresholds from F13 §5.2; any file below its gate fails the run.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/__tests__/**', 'src/test/**', 'src/generated/**', 'src/**/*.d.ts'],
      reporter: ['text-summary', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      thresholds: {
        'src/modules/**/*.service.ts': { lines: 80, perFile: true },
        'src/modules/sessions/session.orchestrator.ts': { lines: 95 },
        'src/modules/evaluations/evaluation.aggregate.ts': { lines: 95 },
      },
    },
    projects: [
      {
        // Offline unit tests: stubs only, no Docker.
        extends: true,
        test: {
          ...nodeTestOptions,
          name: 'api',
          // Eval harness tests run offline with the fake LLM (F13-S8); real evals use `pnpm eval`.
          include: [...(nodeTestOptions.include ?? []), 'evals/**/__tests__/**/*.test.ts'],
          exclude: [...configDefaults.exclude, INTEGRATION],
        },
      },
      {
        // Supertest → real Postgres + Redis in Testcontainers (F13-S2). Requires Docker.
        extends: true,
        test: {
          ...nodeTestOptions,
          name: 'api-int',
          include: [INTEGRATION],
          globalSetup: ['src/test/integration/global-setup.ts'],
          testTimeout: 30_000,
          hookTimeout: 180_000,
        },
      },
    ],
  },
});
