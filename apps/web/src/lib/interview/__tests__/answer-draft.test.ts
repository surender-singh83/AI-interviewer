import { describe, expect, it } from 'vitest';

import { clearAnswerDraft, readAnswerDraft, writeAnswerDraft } from '../answer-draft';

// F09-S12 — the unsent answer survives a refresh in this tab.

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, v),
  };
}

const blocked = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {
    throw new Error('blocked');
  },
} as unknown as Storage;

describe('answer drafts', () => {
  it('keeps a draft per session and clears it', () => {
    const storage = memoryStorage();
    writeAnswerDraft('s1', 'Half an answer', storage);
    writeAnswerDraft('s2', 'Other interview', storage);
    expect(readAnswerDraft('s1', storage)).toBe('Half an answer');
    clearAnswerDraft('s1', storage);
    expect(readAnswerDraft('s1', storage)).toBe('');
    expect(readAnswerDraft('s2', storage)).toBe('Other interview');
  });

  it('an empty or blank draft removes the entry', () => {
    const storage = memoryStorage();
    writeAnswerDraft('s1', 'x', storage);
    writeAnswerDraft('s1', '   ', storage);
    expect(storage.length).toBe(0);
  });

  it('blocked or missing storage never throws', () => {
    expect(() => writeAnswerDraft('s1', 'x', blocked)).not.toThrow();
    expect(readAnswerDraft('s1', blocked)).toBe('');
    expect(readAnswerDraft('s1', null)).toBe('');
  });
});
