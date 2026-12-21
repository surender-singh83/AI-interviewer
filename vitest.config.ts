import { defineConfig } from 'vitest/config';

// Lets `pnpm exec vitest` at the root run every package's suite in one process (handy in the IDE).
// CI and `pnpm test` go through Turborepo, which runs each package's own `test` script.
export default defineConfig({
  test: {
    projects: ['packages/*/vitest.config.ts', 'apps/*/vitest.config.ts'],
  },
});
