import { CSV_IMPORT_MAX_ROWS } from '@aiinterviewer/shared';
import { describe, expect, it } from 'vitest';

import { CsvParseError, parseCsv } from '../../../lib/csv';
import { BadRequestError } from '../../../lib/errors';
import { redactPath } from '../../../middleware/request-logger';
import { parseCandidateCsv } from '../candidate-import';
import { inviteState } from '../invite-state';

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, embedded newlines, CRLF, BOM and blank lines', () => {
    const text = '﻿a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n\r\n1,,3\n';
    expect(parseCsv(text)).toEqual([
      { line: 1, cells: ['a', 'b', 'c'] },
      { line: 2, cells: ['x, y', 'say "hi"', 'line1\nline2'] },
      { line: 5, cells: ['1', '', '3'] },
    ]);
  });

  it('keeps a last row without a trailing newline', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['1', '2'] },
    ]);
  });

  it('rejects unterminated quotes and stray quotes', () => {
    expect(() => parseCsv('a,"b\n1,2')).toThrow(CsvParseError);
    expect(() => parseCsv('a,b"c"')).toThrow(CsvParseError);
  });
});

describe('parseCandidateCsv', () => {
  it('matches header aliases and validates each row', () => {
    const rows = parseCandidateCsv(
      'first_name,SURNAME,E-mail Address,mobile\nJane,Doe,JANE.DOE@example.com,\n,X,bad,abc',
    );
    // "E-mail Address" normalises to "emailaddress".
    expect(rows[0]).toMatchObject({
      line: 2,
      fields: { firstName: 'Jane', lastName: 'Doe', email: 'jane.doe@example.com', phone: null },
      errors: [],
    });
    expect(rows[1]!.fields).toBeUndefined();
    expect(rows[1]!.errors.map((e) => e.field).sort()).toEqual(['email', 'firstName', 'phone']);
  });

  it('throws a 400 for structural problems', () => {
    expect(() => parseCandidateCsv('')).toThrow(BadRequestError);
    expect(() => parseCandidateCsv('firstName,lastName,email')).toThrow(/no candidate rows/);
    expect(() => parseCandidateCsv('firstName,email\na,b@example.com')).toThrow(/last name/);
    expect(() => parseCandidateCsv('a,"b')).toThrow(/malformed/);
    const many = ['firstName,lastName,email'];
    for (let i = 0; i <= CSV_IMPORT_MAX_ROWS; i++) many.push(`a,b,c${i}@example.com`);
    expect(() => parseCandidateCsv(many.join('\n'))).toThrow(/at most/);
  });
});

describe('inviteState', () => {
  const now = new Date('2026-10-30T12:00:00Z');
  const future = new Date('2026-11-01T00:00:00Z');
  const past = new Date('2026-10-29T00:00:00Z');

  it('orders revoked > used > expired > active', () => {
    const base = { expiresAt: future, usedAt: null, revokedAt: null };
    expect(inviteState(base, now)).toBe('ACTIVE');
    expect(inviteState({ ...base, expiresAt: past }, now)).toBe('EXPIRED');
    expect(inviteState({ ...base, expiresAt: past, usedAt: past }, now)).toBe('USED');
    expect(inviteState({ ...base, usedAt: past, revokedAt: now }, now)).toBe('REVOKED');
    expect(inviteState({ ...base, expiresAt: now }, now)).toBe('EXPIRED');
  });
});

describe('redactPath', () => {
  it('removes invite tokens from logged paths', () => {
    expect(redactPath('/api/v1/public/invites/abc123_-XYZ/consent')).toBe(
      '/api/v1/public/invites/[redacted]/consent',
    );
    expect(redactPath('/api/v1/jobs/123')).toBe('/api/v1/jobs/123');
  });
});
