import { describe, expect, it } from 'vitest';

import { createVisibilityTracker, pasteEvent } from '../telemetry';

// F09-S13 — what the browser reports: tab hidden / visible, paste length. Never content.

describe('createVisibilityTracker', () => {
  it('reports hidden, then visible with how long the tab was away', () => {
    const t = createVisibilityTracker();
    expect(t.hidden(10_000)).toEqual({ type: 'TAB_HIDDEN' });
    expect(t.visible(52_400)).toEqual({ type: 'TAB_VISIBLE', hiddenSeconds: 42 });
  });

  it('reports each change once', () => {
    const t = createVisibilityTracker();
    t.hidden(0);
    expect(t.hidden(1_000)).toBeNull();
    t.visible(2_000);
    expect(t.visible(3_000)).toBeNull();
  });

  it('a visible without a reported hidden says nothing', () => {
    expect(createVisibilityTracker().visible(5_000)).toBeNull();
  });

  it('caps the duration at a day and never goes negative', () => {
    const t = createVisibilityTracker();
    t.hidden(0);
    expect(t.visible(3 * 86_400_000)).toEqual({ type: 'TAB_VISIBLE', hiddenSeconds: 86_400 });
    t.hidden(10_000);
    expect(t.visible(5_000)).toEqual({ type: 'TAB_VISIBLE', hiddenSeconds: 0 });
  });
});

describe('pasteEvent', () => {
  it('reports the length only, never the text', () => {
    const event = pasteEvent('SELECT * FROM users;');
    expect(event).toEqual({ type: 'PASTE', chars: 20 });
    expect(JSON.stringify(event)).not.toContain('SELECT');
  });

  it('ignores an empty paste', () => {
    expect(pasteEvent('')).toBeNull();
  });
});
