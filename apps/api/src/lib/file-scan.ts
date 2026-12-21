import { Socket } from 'node:net';

import { BadRequestError, ServiceUnavailableError } from './errors';

// F12-S7 — malware scan for every upload (called after the real type was read from the bytes).
// 1. Built-in rules, always on: the EICAR test file, macro-enabled Word files, PDFs that launch
//    programs or run JavaScript. These are cheap and catch the common document attacks.
// 2. ClamAV (clamd INSTREAM over TCP) when CLAMAV_HOST is set. If it is configured but
//    unreachable the upload is refused (fail closed), never stored unscanned.

export interface UploadScanner {
  /** Resolves if the file is clean; throws `BadRequestError` (infected) or 503 (scanner down). */
  scan(data: Buffer, meta: { mimeType: string }): Promise<void>;
}

const REJECTED =
  'This file was rejected by the security scan. Upload a plain PDF or Word document.';

// The standard antivirus test string (harmless by design), split so this file is not flagged.
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export function builtInFindings(data: Buffer, mimeType: string): string[] {
  const findings: string[] = [];
  if (data.includes(EICAR)) findings.push('eicar-test');
  if (mimeType.includes('wordprocessingml') && data.includes('vbaProject.bin')) {
    findings.push('office-macro');
  }
  if (mimeType === 'application/pdf') {
    if (/\/Launch\b/.test(data.toString('latin1'))) findings.push('pdf-launch-action');
    if (/\/(JavaScript|JS)\b/.test(data.toString('latin1'))) findings.push('pdf-javascript');
  }
  return findings;
}

export const builtInScanner: UploadScanner = {
  async scan(data, meta) {
    if (builtInFindings(data, meta.mimeType).length > 0) throw new BadRequestError(REJECTED);
  },
};

const CHUNK = 64 * 1024;

/** Sends the bytes to clamd (`zINSTREAM`) and returns its verdict line, e.g. `stream: OK`. */
export function clamdScan(
  data: Buffer,
  options: { host: string; port: number; timeoutMs: number },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    const chunks: Buffer[] = [];
    socket.setTimeout(options.timeoutMs);
    socket.once('timeout', () => socket.destroy(new Error('clamd timeout')));
    socket.once('error', reject);
    socket.on('data', (c: Buffer) => chunks.push(c));
    socket.once('close', () =>
      resolve(Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim()),
    );
    socket.connect(options.port, options.host, () => {
      socket.write('zINSTREAM\0');
      for (let i = 0; i < data.length; i += CHUNK) {
        const part = data.subarray(i, i + CHUNK);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(part.length);
        socket.write(size);
        socket.write(part);
      }
      socket.end(Buffer.alloc(4)); // zero-length chunk ends the stream
    });
  });
}

export function createClamavScanner(options: {
  host: string;
  port: number;
  timeoutMs?: number;
  scan?: typeof clamdScan;
}): UploadScanner {
  const run = options.scan ?? clamdScan;
  return {
    async scan(data) {
      let verdict: string;
      try {
        verdict = await run(data, {
          host: options.host,
          port: options.port,
          timeoutMs: options.timeoutMs ?? 15_000,
        });
      } catch {
        throw new ServiceUnavailableError(
          'Files cannot be checked right now. Please try again later.',
        );
      }
      if (/\bOK$/.test(verdict)) return;
      if (/FOUND$/.test(verdict)) throw new BadRequestError(REJECTED);
      throw new ServiceUnavailableError(
        'Files cannot be checked right now. Please try again later.',
      );
    },
  };
}

/** Runs each scanner in order. */
export function combineScanners(...scanners: UploadScanner[]): UploadScanner {
  return {
    async scan(data, meta) {
      for (const s of scanners) await s.scan(data, meta);
    },
  };
}

let activeScanner: UploadScanner = builtInScanner;

/** Set once at startup from config (`createApp`). Defaults to the built-in rules. */
export function setUploadScanner(scanner: UploadScanner): void {
  activeScanner = scanner;
}

export async function scanUpload(data: Buffer, meta: { mimeType: string }): Promise<void> {
  await activeScanner.scan(data, meta);
}
