import node from '@aiinterviewer/config/eslint/node';

// Root-level tooling files only; each workspace package has its own eslint.config.js.
export default [{ ignores: ['apps/**', 'packages/**', '.claude/**'] }, ...node];
