import { fileURLToPath } from 'node:url';

import { nodeTestOptions } from '@aiinterviewer/config/vitest/node';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const alias = { '@': fileURLToPath(new URL('./src', import.meta.url)) };

// Two projects: `web` (Node, lib/ unit tests, *.test.ts) and `web-dom` (jsdom + React Testing
// Library + MSW for component tests, *.test.tsx; F13-S5). Browser E2E lives in e2e/ (Playwright).
export default defineConfig({
  plugins: [react()],
  resolve: { alias },
  test: {
    projects: [
      {
        extends: true,
        test: { ...nodeTestOptions, name: 'web' },
      },
      {
        extends: true,
        test: {
          ...nodeTestOptions,
          name: 'web-dom',
          environment: 'jsdom',
          include: ['src/**/__tests__/**/*.test.tsx'],
          setupFiles: ['src/test/setup-dom.ts'],
        },
      },
    ],
  },
});
