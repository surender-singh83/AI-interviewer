import { describe, expect, it } from 'vitest';

import { captureLogger } from '../../test/helpers';
import { REDACTED, redactPii, redactString } from '../redact';

// F12-S3 — personal data never reaches the logs.

describe('redactPii', () => {
  it('masks PII fields at any depth, keeps ids and non-PII values', () => {
    const out = redactPii({
      candidateId: '0b6f1f0e-1d7c-4a37-9a8a-1c9f3f3b2d11',
      email: 'jane.doe@example.com',
      nested: { firstName: 'Jane', LastName: 'Doe', phone: '+1 555 0100', status: 'ACTIVE' },
      messages: [{ role: 'user', content: 'My name is Jane' }],
      resumeText: 'Five years of TypeScript',
      transcript: ['hi'],
      count: 3,
    });
    expect(out).toEqual({
      candidateId: '0b6f1f0e-1d7c-4a37-9a8a-1c9f3f3b2d11',
      email: REDACTED,
      nested: { firstName: REDACTED, LastName: REDACTED, phone: REDACTED, status: 'ACTIVE' },
      messages: REDACTED,
      resumeText: REDACTED,
      transcript: REDACTED,
      count: 3,
    });
  });

  it('strips emails and international phone numbers from free text, not timestamps or ids', () => {
    expect(redactString('Invite for jane.doe@example.com (+44 20 7946 0000) failed')).toBe(
      'Invite for [EMAIL] ([PHONE]) failed',
    );
    const safe = '2026-12-16T10:00:00.000Z id 0b6f1f0e-1d7c-4a37-9a8a-1c9f3f3b2d11 took 12345 ms';
    expect(redactString(safe)).toBe(safe);
  });

  it('copes with cycles and deep objects', () => {
    const a: Record<string, unknown> = { name: 'x' };
    a.self = a;
    expect(redactPii(a)).toEqual({ name: 'x', self: '[Circular]' });
    let deep: Record<string, unknown> = { v: 1 };
    for (let i = 0; i < 12; i += 1) deep = { d: deep };
    expect(JSON.stringify(redactPii(deep))).toContain('[Truncated]');
  });
});

describe('logger', () => {
  it('redacts PII in log objects, errors and messages', () => {
    const { logger, lines } = captureLogger();
    logger.info({ candidate: { email: 'jane.doe@example.com', id: 'c1' } }, 'Created');
    logger.warn('Mail to jane.doe@example.com bounced');
    logger.error({ err: new Error('Unique constraint failed for jane.doe@example.com') }, 'Failed');
    logger.info({ body: { note: 'Call Jane' }, summary: 'Strong candidate' }, 'Saved');
    const text = JSON.stringify(lines);
    expect(text).not.toContain('jane.doe@example.com');
    expect(text).not.toContain('Call Jane');
    expect(text).not.toContain('Strong candidate');
    expect(lines[0]).toMatchObject({ candidate: { email: REDACTED, id: 'c1' }, msg: 'Created' });
    expect(lines[1]!.msg).toBe('Mail to [EMAIL] bounced');
  });
});
