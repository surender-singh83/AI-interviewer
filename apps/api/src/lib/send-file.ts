import type { Response } from 'express';

/** RFC 6266 attachment header that survives non-ASCII names. */
function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** Sends a stored file as a download that is never cached by shared caches. */
export function sendFile(
  res: Response,
  file: { data: Buffer; mimeType: string; originalName: string },
): void {
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', contentDisposition(file.originalName));
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(file.data);
}
