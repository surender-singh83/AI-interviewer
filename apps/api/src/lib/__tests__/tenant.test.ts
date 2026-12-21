import { describe, expect, it } from 'vitest';

import { scoped, tenantScope } from '../tenant';

describe('tenant scoping', () => {
  const scope = tenantScope('org-a');

  it('adds orgId to a where clause', () => {
    expect(scoped(scope, { id: 'x' })).toEqual({ id: 'x', orgId: 'org-a' });
    expect(scoped(scope)).toEqual({ orgId: 'org-a' });
  });

  it('cannot be overridden by a caller-supplied orgId', () => {
    expect(scoped(scope, { orgId: 'org-b', id: 'x' })).toEqual({ id: 'x', orgId: 'org-a' });
  });

  it('refuses an empty scope', () => {
    expect(() => tenantScope('')).toThrow();
  });
});
