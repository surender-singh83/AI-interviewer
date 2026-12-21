import { describe, expect, it } from 'vitest';

import {
  listAuditLogsQuerySchema,
  scoreDistributionQuerySchema,
  updateOrgDataSettingsRequestSchema,
} from '../privacy';

describe('F12 privacy schemas', () => {
  it('retention days: whole days within 30-3650, coerced from form input, nothing else', () => {
    expect(updateOrgDataSettingsRequestSchema.parse({ retentionDays: '90' })).toEqual({
      retentionDays: 90,
    });
    for (const bad of [
      { retentionDays: 29 },
      { retentionDays: 3651 },
      { retentionDays: 30.5 },
      { retentionDays: 90, x: 1 },
    ]) {
      expect(updateOrgDataSettingsRequestSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('audit log query: known actions and resource types only, ISO dates, paginated', () => {
    expect(listAuditLogsQuerySchema.parse({ action: 'NOTE_ADDED' })).toMatchObject({
      page: 1,
      pageSize: 20,
      action: 'NOTE_ADDED',
    });
    expect(listAuditLogsQuerySchema.safeParse({ action: 'DROP_TABLE' }).success).toBe(false);
    expect(listAuditLogsQuerySchema.safeParse({ resourceType: 'JOB' }).success).toBe(false);
    expect(listAuditLogsQuerySchema.safeParse({ from: 'yesterday' }).success).toBe(false);
  });

  it('score distribution: 1-24 months, default 6', () => {
    expect(scoreDistributionQuerySchema.parse({})).toEqual({ months: 6 });
    expect(scoreDistributionQuerySchema.safeParse({ months: '25' }).success).toBe(false);
  });
});
