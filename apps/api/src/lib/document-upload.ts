import { basename } from 'node:path';

import {
  detectDocumentType,
  DOCUMENT_MIME_TYPES,
  extractDocumentText,
  normaliseText,
  type DocumentType,
} from './document-text';
import { BadRequestError, PayloadTooLargeError } from './errors';
import { scanUpload } from './file-scan';
import type { Logger } from './logger';

/** A file received through `singleFileUpload`. */
export interface UploadedFile {
  buffer: Buffer;
  originalName: string;
  size: number;
}

/** Keeps a display-safe file name: no path, no control characters, bounded length. */
export function cleanFileName(name: string, fallback: string): string {
  const printable = [...basename(name.replace(/\\/g, '/'))]
    .filter((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) !== 0x7f)
    .join('')
    .trim();
  return (printable || fallback).slice(0, 200);
}

/**
 * Validates an uploaded PDF/DOCX (size, real type from its bytes, malware scan) and extracts its
 * text. The text is empty for documents without a text layer (e.g. scans); callers decide whether
 * that is acceptable.
 */
export async function readDocumentUpload(
  file: UploadedFile,
  options: { maxBytes: number; maxTextLength: number; logger: Logger; logContext: object },
): Promise<{ type: DocumentType; mimeType: string; text: string }> {
  if (file.size > options.maxBytes) {
    throw new PayloadTooLargeError(
      `The file is larger than ${Math.round(options.maxBytes / 1024 / 1024)} MB.`,
    );
  }
  const type = detectDocumentType(file.buffer);
  if (!type) throw new BadRequestError('Upload a PDF or Word (.docx) file.');
  const mimeType = DOCUMENT_MIME_TYPES[type];
  await scanUpload(file.buffer, { mimeType });

  try {
    const text = normaliseText(await extractDocumentText(file.buffer, type), options.maxTextLength);
    return { type, mimeType, text };
  } catch (err) {
    options.logger.warn(
      { ...options.logContext, type, reason: err instanceof Error ? err.name : 'unknown' },
      'Document text extraction failed',
    );
    throw new BadRequestError(
      'This file could not be read. Check that it is a valid, unprotected document.',
    );
  }
}
