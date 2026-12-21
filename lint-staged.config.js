/**
 * Runs on `git commit` (via .husky/pre-commit) against staged files only.
 * ESLint resolves the nearest eslint.config.js per file, so each package keeps its own rules.
 * @type {import('lint-staged').Configuration}
 */
export default {
  '*.{ts,tsx,js,mjs,cjs}': ['eslint --fix --no-warn-ignored', 'prettier --write'],
  '*.{json,md,yml,yaml,css}': 'prettier --write',
};
