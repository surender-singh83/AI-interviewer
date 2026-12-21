/**
 * Conventional Commits, e.g. `feat(api): job CRUD [F05-S3]`.
 * Scope is optional but, when given, should name the area touched.
 * @type {import('@commitlint/types').UserConfig}
 */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      ['api', 'web', 'shared', 'config', 'infra', 'specs', 'deps', 'ci', 'claude'],
    ],
    'header-max-length': [2, 'always', 100],
  },
};
