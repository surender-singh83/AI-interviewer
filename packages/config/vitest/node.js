/**
 * Shared Vitest options for Node packages. Tests live beside code in `__tests__/` (CLAUDE.md).
 * Usage: `export default defineConfig({ test: { ...nodeTestOptions } })`.
 * @type {import('vitest/node').TestUserConfig}
 */
export const nodeTestOptions = {
  environment: 'node',
  include: ['src/**/__tests__/**/*.test.ts', 'src/**/*.test.ts'],
  // The suite must run offline; never talk to the real LLM from tests (CLAUDE.md).
  restoreMocks: true,
  unstubEnvs: true,
};
