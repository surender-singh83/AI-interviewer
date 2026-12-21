import { nodeTestOptions } from '@aiinterviewer/config/vitest/node';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { ...nodeTestOptions, name: 'shared' },
});
