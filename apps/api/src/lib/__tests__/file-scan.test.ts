import { describe, expect, it, vi } from 'vitest';

import { BadRequestError, ServiceUnavailableError } from '../errors';
import {
  builtInFindings,
  combineScanners,
  createClamavScanner,
  builtInScanner,
} from '../file-scan';

// F12-S7 — upload scanning rules and the ClamAV integration point.

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('built-in rules', () => {
  it('flags the EICAR file, macros, launch actions and PDF JavaScript', () => {
    expect(builtInFindings(Buffer.from(`%PDF-1.4 ${EICAR}`), PDF)).toContain('eicar-test');
    expect(
      builtInFindings(Buffer.from('PK\x03\x04 word/document.xml word/vbaProject.bin'), DOCX),
    ).toEqual(['office-macro']);
    expect(builtInFindings(Buffer.from('%PDF-1.4 << /S /Launch /F (cmd.exe) >>'), PDF)).toEqual([
      'pdf-launch-action',
    ]);
    expect(builtInFindings(Buffer.from('%PDF-1.4 << /JS (app.alert(1)) >>'), PDF)).toEqual([
      'pdf-javascript',
    ]);
  });

  it('passes ordinary documents', async () => {
    expect(builtInFindings(Buffer.from('%PDF-1.4 << /Type /Page /JSON >> text'), PDF)).toEqual([]);
    await expect(
      builtInScanner.scan(Buffer.from('PK\x03\x04 word/document.xml'), { mimeType: DOCX }),
    ).resolves.toBeUndefined();
  });
});

describe('ClamAV scanner', () => {
  const meta = { mimeType: PDF };
  it('accepts OK, rejects FOUND, and fails closed when clamd is down or unclear', async () => {
    const ok = createClamavScanner({
      host: 'clamd',
      port: 3310,
      scan: vi.fn().mockResolvedValue('stream: OK'),
    });
    await expect(ok.scan(Buffer.from('x'), meta)).resolves.toBeUndefined();

    const infected = createClamavScanner({
      host: 'clamd',
      port: 3310,
      scan: vi.fn().mockResolvedValue('stream: Win.Test.EICAR_HDB-1 FOUND'),
    });
    await expect(infected.scan(Buffer.from('x'), meta)).rejects.toBeInstanceOf(BadRequestError);

    const down = createClamavScanner({
      host: 'clamd',
      port: 3310,
      scan: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    });
    await expect(down.scan(Buffer.from('x'), meta)).rejects.toBeInstanceOf(ServiceUnavailableError);

    const odd = createClamavScanner({
      host: 'clamd',
      port: 3310,
      scan: vi.fn().mockResolvedValue('INSTREAM size limit exceeded. ERROR'),
    });
    await expect(odd.scan(Buffer.from('x'), meta)).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('runs combined scanners in order and stops at the first rejection', async () => {
    const second = { scan: vi.fn().mockResolvedValue(undefined) };
    await expect(
      combineScanners(builtInScanner, second).scan(Buffer.from(EICAR), meta),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(second.scan).not.toHaveBeenCalled();
  });
});
