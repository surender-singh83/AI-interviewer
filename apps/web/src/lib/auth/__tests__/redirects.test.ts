import { describe, expect, it } from 'vitest';

import { DEFAULT_AFTER_LOGIN, loginUrl, safeNextPath } from '../redirects';

describe('safeNextPath', () => {
  it('keeps in-app paths', () => {
    expect(safeNextPath('/settings/team?tab=invites')).toBe('/settings/team?tab=invites');
  });

  it.each([
    undefined,
    null,
    '',
    'https://evil.example.com',
    '//evil.example.com',
    '/\\evil.example.com',
    'javascript:alert(1)',
  ])('falls back to the dashboard for %s', (next) => {
    expect(safeNextPath(next)).toBe(DEFAULT_AFTER_LOGIN);
  });
});

describe('loginUrl', () => {
  it('carries the destination', () => {
    expect(loginUrl('/jobs?page=2')).toBe('/login?next=%2Fjobs%3Fpage%3D2');
    expect(loginUrl()).toBe('/login');
  });
});
