import { describe, expect, it } from 'vitest';

import { interviewConnectionId } from '../connection-id';

// F09-S10 — the tab id survives a refresh (sessionStorage) and is a UUID the API accepts.

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('interviewConnectionId', () => {
  it('creates a UUID once and returns the same one afterwards', () => {
    const storage = memoryStorage();
    const first = interviewConnectionId(storage);
    expect(first).toMatch(UUID);
    expect(interviewConnectionId(storage)).toBe(first);
  });

  it('replaces a stored value that is not a UUID', () => {
    const storage = memoryStorage({ 'aiinterviewer.interview.connection': 'tampered' });
    expect(interviewConnectionId(storage)).toMatch(UUID);
  });

  it('still works when storage is blocked', () => {
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(interviewConnectionId(blocked)).toMatch(UUID);
  });
});
