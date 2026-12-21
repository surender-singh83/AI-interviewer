import { describe, expect, it } from 'vitest';

import { healthLiveResponseSchema } from '../health';

describe('healthLiveResponseSchema', () => {
  it('accepts a valid live response', () => {
    const parsed = healthLiveResponseSchema.parse({
      status: 'ok',
      uptimeSeconds: 12.5,
      timestamp: '2026-01-01T00:00:00.000Z',
    });
    expect(parsed.status).toBe('ok');
  });

  it('rejects an unknown status and a non-ISO timestamp', () => {
    const result = healthLiveResponseSchema.safeParse({
      status: 'down',
      uptimeSeconds: 1,
      timestamp: 'yesterday',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['status', 'timestamp']);
  });
});
