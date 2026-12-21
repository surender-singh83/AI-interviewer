import globals from 'globals';

import base from './base.js';

/** Flat config for Node services (apps/api) and Node-run tooling files. */
export default [
  ...base,
  {
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      // Use the pino logger (F02) — console output bypasses requestId and PII redaction.
      'no-console': 'warn',
    },
  },
];
