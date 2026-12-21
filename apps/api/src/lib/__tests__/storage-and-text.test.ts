import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { samplePdf } from '../../test/sample-pdf';
import { detectDocumentType, extractDocumentText, normaliseText } from '../document-text';
import { createLocalStorage, StorageNotFoundError } from '../storage';

describe('local storage (S5)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'aii-storage-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('round-trips bytes and deletes idempotently', async () => {
    const storage = createLocalStorage(dir);
    const key = 'org-1/jobs/abc.pdf';

    await storage.put(key, Buffer.from('hello'), 'application/pdf');
    expect((await storage.get(key)).toString()).toBe('hello');

    await storage.delete(key);
    await storage.delete(key);
    await expect(storage.get(key)).rejects.toBeInstanceOf(StorageNotFoundError);
  });

  it.each(['../escape.txt', 'a/../../b', '/abs/path', 'a//b', 'a\\b', '.hidden', ''])(
    'rejects unsafe key %j',
    async (key) => {
      const storage = createLocalStorage(dir);
      await expect(storage.put(key, Buffer.from('x'), 'text/plain')).rejects.toThrow(
        'Invalid storage key',
      );
    },
  );
});

describe('document text (S6)', () => {
  it('detects documents by their bytes, not their names', () => {
    expect(detectDocumentType(samplePdf(['hi']))).toBe('pdf');
    expect(detectDocumentType(Buffer.from('PK\u0003\u0004....word/document.xml...'))).toBe('docx');
    expect(detectDocumentType(Buffer.from('PK\u0003\u0004 just a zip'))).toBeNull();
    expect(detectDocumentType(Buffer.from('MZ executable'))).toBeNull();
  });

  it('extracts text from a real PDF', async () => {
    const text = await extractDocumentText(
      samplePdf(['Senior Backend Engineer', 'Requirements: TypeScript, PostgreSQL']),
      'pdf',
    );
    expect(normaliseText(text, 1000)).toBe(
      'Senior Backend Engineer\nRequirements: TypeScript, PostgreSQL',
    );
  });

  it('normalises whitespace and caps the length', () => {
    expect(normaliseText('  a \t b\r\n\r\n\r\n\n c  ', 100)).toBe('a b\n\nc');
    expect(normaliseText('abcdef', 3)).toBe('abc');
  });
});
