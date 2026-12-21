import type { RequestHandler } from 'express';
import multer from 'multer';

import { BadRequestError, PayloadTooLargeError } from '../lib/errors';

/**
 * Accepts exactly one multipart file in `field`, buffered in memory (small documents only),
 * and reports problems through the standard error envelope. Content checks (type sniffing,
 * malware scan) happen in the service, not here.
 */
export function singleFileUpload(field: string, maxBytes: number): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 5, parts: 6 },
    // Decode non-ASCII file names as UTF-8 (multer defaults to latin1).
    defParamCharset: 'utf8',
  }).single(field);

  return (req, res, next) => {
    upload(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        next(
          err.code === 'LIMIT_FILE_SIZE'
            ? new PayloadTooLargeError(
                `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`,
              )
            : new BadRequestError(`Upload exactly one file in the "${field}" field.`),
        );
        return;
      }
      if (err) {
        next(err instanceof Error ? new BadRequestError('Invalid upload') : err);
        return;
      }
      if (!req.file) {
        next(new BadRequestError(`Attach a file in the "${field}" field.`));
        return;
      }
      next();
    });
  };
}
