import { describe, expect, it } from 'vitest';

import { describeRemaining, formatClock, remainingSeconds, timeLevel, timeNotice } from '../timer';

// F09-S11 — the countdown runs from the server's snapshot, timed by the client's own clock.

const timer = (overrides: Partial<Parameters<typeof remainingSeconds>[0]> = {}) => ({
  durationSeconds: 1800,
  elapsedSeconds: 600,
  remainingSeconds: 1200,
  running: true,
  serverNow: '2026-12-14T10:10:00.000Z',
  ...overrides,
});

describe('remainingSeconds', () => {
  const syncedAt = 1_000_000;

  it('counts down from the snapshot by the time since it arrived', () => {
    expect(remainingSeconds(timer(), syncedAt, syncedAt)).toBe(1200);
    expect(remainingSeconds(timer(), syncedAt, syncedAt + 999)).toBe(1200);
    expect(remainingSeconds(timer(), syncedAt, syncedAt + 61_000)).toBe(1139);
  });

  it('ignores the server clock, so a wrong client clock does not matter', () => {
    const skewed = timer({ serverNow: '2020-01-01T00:00:00.000Z' });
    expect(remainingSeconds(skewed, syncedAt, syncedAt + 5_000)).toBe(1195);
  });

  it('stops at zero', () => {
    expect(remainingSeconds(timer(), syncedAt, syncedAt + 5_000_000)).toBe(0);
  });

  it('does not run while paused', () => {
    expect(remainingSeconds(timer({ running: false }), syncedAt, syncedAt + 60_000)).toBe(1200);
  });

  it('never counts up before the snapshot (clock not started yet)', () => {
    expect(remainingSeconds(timer(), syncedAt, 0)).toBe(1200);
  });

  it('a refresh shows the server value again (no reset, no drift)', () => {
    // Before the refresh the client showed 1139; the new snapshot says what the server knows.
    const after = timer({ elapsedSeconds: 662, remainingSeconds: 1138 });
    expect(remainingSeconds(after, syncedAt + 62_000, syncedAt + 62_000)).toBe(1138);
  });
});

describe('formatClock', () => {
  it.each([
    [0, '00:00'],
    [5, '00:05'],
    [65, '01:05'],
    [1800, '30:00'],
    [3600, '1:00:00'],
    [3725, '1:02:05'],
    [-3, '00:00'],
  ])('%i → %s', (seconds, text) => expect(formatClock(seconds)).toBe(text));
});

describe('describeRemaining', () => {
  it.each([
    [0, 'No time left'],
    [1, '1 second left'],
    [60, '1 minute left'],
    [125, '2 minutes 5 seconds left'],
  ])('%i → %s', (seconds, text) => expect(describeRemaining(seconds)).toBe(text));
});

describe('timeLevel and timeNotice', () => {
  it.each([
    [301, 'normal'],
    [300, 'warning'],
    [61, 'warning'],
    [60, 'critical'],
    [1, 'critical'],
    [0, 'up'],
  ] as const)('%i s → %s', (seconds, level) => expect(timeLevel(seconds)).toBe(level));

  it('warns at 5 and 1 minute left and when time is up', () => {
    expect(timeNotice('normal')).toBeNull();
    expect(timeNotice('warning')).toMatch(/5 minutes/);
    expect(timeNotice('critical')).toMatch(/1 minute/);
    expect(timeNotice('up')).toMatch(/Time is up/);
  });
});
