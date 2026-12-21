import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

import base from './base.js';

/** Flat config for the Next.js app: base rules + Next.js/React/a11y rules (Core Web Vitals). */
export default [
  ...base,
  ...nextCoreWebVitals,
  {
    languageOptions: {
      // Next's config swaps in its own parser; the typescript-eslint rules in `base` need this one
      // (it parses JS/JSX too).
      parser: tseslint.parser,
      globals: { ...globals.browser, ...globals.node },
    },
  },
  // Re-apply after Next's configs so formatting stays Prettier's job.
  prettier,
];
