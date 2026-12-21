import { describe, expect, it } from 'vitest';

import { runSystemCheck, systemCheckPasses, type BrowserEnv } from '../system-check';

// F09 §5.4 — the browser check before the interview opens.

function storage(): NonNullable<BrowserEnv['sessionStorage']> {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const modern = (): BrowserEnv => ({
  ReadableStream: class {},
  TextDecoder: class {},
  AbortController: class {},
  Response: { prototype: { body: null } },
  sessionStorage: storage(),
  navigator: { onLine: true },
});

const byId = (env: BrowserEnv) => Object.fromEntries(runSystemCheck(env).map((i) => [i.id, i.ok]));

describe('runSystemCheck', () => {
  it('a modern browser passes everything', () => {
    const items = runSystemCheck(modern());
    expect(items.every((i) => i.ok)).toBe(true);
    expect(systemCheckPasses(items)).toBe(true);
  });

  it('no streaming support blocks the interview', () => {
    const items = runSystemCheck({ ...modern(), ReadableStream: undefined });
    expect(byId({ ...modern(), ReadableStream: undefined }).streaming).toBe(false);
    expect(systemCheckPasses(items)).toBe(false);
  });

  it('blocked storage and being offline only warn', () => {
    const env: BrowserEnv = {
      ...modern(),
      sessionStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('blocked');
        },
        removeItem: () => {},
      },
      navigator: { onLine: false },
    };
    expect(byId(env)).toMatchObject({ storage: false, online: false });
    expect(systemCheckPasses(runSystemCheck(env))).toBe(true);
  });

  it('leaves nothing behind in storage', () => {
    const s = storage();
    runSystemCheck({ ...modern(), sessionStorage: s });
    expect(s.getItem('aiinterviewer.check')).toBeNull();
  });
});
