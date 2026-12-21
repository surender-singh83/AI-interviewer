import type { TemplateListItem, TemplateStatus } from '@aiinterviewer/shared';
import { describe, expect, it } from 'vitest';

import { isGenerating } from '../../hooks/use-templates';
import { defaultVersionId, generateBlocker, templateTotals, versionLabel } from '../labels';

// F08-S8 — helpers behind the Template tab.

const item = (version: number, status: TemplateStatus): TemplateListItem => ({
  id: `id-${version}`,
  jobId: 'job',
  version,
  status,
  errorCode: status === 'FAILED' ? 'AI_UNAVAILABLE' : null,
  createdAt: '2026-11-16T00:00:00.000Z',
  updatedAt: '2026-11-16T00:00:00.000Z',
  approvedAt: null,
  sectionCount: 0,
  questionCount: 0,
});

describe('defaultVersionId', () => {
  it('prefers a generation in progress, then the newest draft, then the approved version', () => {
    expect(defaultVersionId([item(3, 'DRAFT'), item(2, 'GENERATING'), item(1, 'APPROVED')])).toBe(
      'id-2',
    );
    expect(defaultVersionId([item(3, 'FAILED'), item(2, 'DRAFT'), item(1, 'DRAFT')])).toBe('id-2');
    expect(defaultVersionId([item(3, 'FAILED'), item(2, 'APPROVED'), item(1, 'SUPERSEDED')])).toBe(
      'id-2',
    );
  });

  it('falls back to the newest version, and to nothing for an empty list', () => {
    expect(defaultVersionId([item(2, 'FAILED'), item(1, 'FAILED')])).toBe('id-2');
    expect(defaultVersionId([])).toBeUndefined();
  });
});

describe('isGenerating', () => {
  it('is true only while some version is GENERATING', () => {
    expect(isGenerating(undefined)).toBe(false);
    expect(isGenerating([item(1, 'DRAFT')])).toBe(false);
    expect(isGenerating([item(2, 'GENERATING'), item(1, 'DRAFT')])).toBe(true);
  });
});

describe('templateTotals', () => {
  it('adds up minutes, questions and flagged questions', () => {
    const q = (flags: number) => ({
      complianceFlags: Array.from({ length: flags }, () => ({
        category: 'AGE' as const,
        source: 'RULE' as const,
        reason: 'x',
      })),
    });
    const totals = templateTotals({
      sections: [
        { timeBudgetMinutes: 5, questions: [q(0), q(2)] },
        { timeBudgetMinutes: 7, questions: [q(1)] },
      ],
    } as never);
    expect(totals).toEqual({ minutes: 12, questions: 3, flaggedQuestions: 2 });
  });
});

describe('versionLabel and generateBlocker', () => {
  it('labels versions for the picker', () => {
    expect(versionLabel(item(3, 'SUPERSEDED'))).toBe('v3 · Superseded');
  });

  it('explains why a plan cannot be generated', () => {
    expect(generateBlocker({ status: 'ARCHIVED', skills: [{}] })).toMatch(/read-only/);
    expect(generateBlocker({ status: 'DRAFT', skills: [] })).toMatch(/at least one skill/);
    expect(generateBlocker({ status: 'OPEN', skills: [{}] })).toBeNull();
  });
});
