import { describe, expect, it } from 'vitest';

import { securityHeaders } from '../../../../security-headers';
import { bandClassName, bandSegments, monthLabel } from '../distribution';
import {
  auditActor,
  auditDetails,
  auditResourceHref,
  dayEnd,
  dayStart,
  formatRate,
} from '../labels';

const ID = '0b6f1f0e-1d7c-4a37-9a8a-1c9f3f3b2d11';

describe('audit labels', () => {
  it('names the actor, falling back for system, candidates and removed users', () => {
    expect(auditActor({ actorType: 'USER', actorName: 'Riley Admin', actorId: ID })).toBe(
      'Riley Admin',
    );
    expect(auditActor({ actorType: 'USER', actorName: null, actorId: ID })).toBe(
      'Former team member',
    );
    expect(auditActor({ actorType: 'SYSTEM', actorName: null, actorId: null })).toBe('System');
    expect(auditActor({ actorType: 'CANDIDATE', actorName: null, actorId: ID })).toBe('Candidate');
  });

  it('links applications only', () => {
    expect(auditResourceHref({ resourceType: 'APPLICATION', resourceId: ID })).toBe(
      `/applications/${ID}`,
    );
    expect(auditResourceHref({ resourceType: 'CANDIDATE', resourceId: ID })).toBeNull();
    expect(auditResourceHref({ resourceType: 'APPLICATION', resourceId: null })).toBeNull();
  });

  it('formats details, dates and rates', () => {
    expect(auditDetails({ decision: 'ADVANCE', note: null, newScore: 3 })).toBe(
      'decision: ADVANCE · newScore: 3',
    );
    expect(auditDetails({})).toBe('');
    expect(dayStart('')).toBeUndefined();
    expect(new Date(dayStart('2026-12-16')!).getTime()).toBeLessThan(
      new Date(dayEnd('2026-12-16')!).getTime(),
    );
    expect(formatRate(0.333)).toBe('33%');
    expect(formatRate(null)).toBe('–');
  });
});

describe('score bands', () => {
  it('lists non-empty bands lowest first with their share', () => {
    expect(bandSegments({ buckets: { '1-2': 0, '2-3': 1, '3-4': 2, '4-5': 1 } })).toEqual([
      { bucket: '2-3', count: 1, share: 25 },
      { bucket: '3-4', count: 2, share: 50 },
      { bucket: '4-5', count: 1, share: 25 },
    ]);
    expect(bandSegments({ buckets: { '1-2': 0, '2-3': 0, '3-4': 0, '4-5': 0 } })).toEqual([]);
  });

  it('gives every band its own ramp step, light and dark', () => {
    const classes = (['1-2', '2-3', '3-4', '4-5'] as const).map(bandClassName);
    expect(new Set(classes).size).toBe(4);
    for (const c of classes) expect(c).toMatch(/bg-\[#[0-9a-f]{6}\].*dark:bg-\[#[0-9a-f]{6}\]/);
  });

  it('labels months in UTC', () => {
    expect(monthLabel('2026-12')).toMatch(/Dec/);
    expect(monthLabel('2026-12')).toMatch(/2026/);
  });
});

describe('web security headers (F12-S2)', () => {
  const get = (h: { key: string; value: string }[], key: string) =>
    h.find((x) => x.key === key)?.value;

  it('production: HSTS, no framing, no CSP here (it is per request, see proxy)', () => {
    const h = securityHeaders({ dev: false });
    expect(get(h, 'X-Frame-Options')).toBe('DENY');
    expect(get(h, 'Strict-Transport-Security')).toContain('max-age=63072000');
    expect(get(h, 'Permissions-Policy')).toContain('camera=()');
    expect(get(h, 'Content-Security-Policy')).toBeUndefined();
  });

  it('development has no HSTS', () => {
    expect(get(securityHeaders({ dev: true }), 'Strict-Transport-Security')).toBeUndefined();
  });
});
