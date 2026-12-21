import { randomUUID } from 'node:crypto';

import type { RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';

import type { Logger } from '../lib/logger';

export const REQUEST_ID_HEADER = 'x-request-id';

// Accept a caller-supplied id only if it is short and log-safe; otherwise generate one.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Invite tokens travel in the path of candidate links (F06); never write them to logs. */
export function redactPath(path: string): string {
  return path.replace(/(\/public\/invites\/)[^/]+/, '$1[redacted]');
}

/**
 * Assigns `req.id` (from `x-request-id` or a new UUID), echoes it in the response header, and
 * binds it as `requestId` on every log line written through `req.log`.
 */
export function requestLogger(logger: Logger): RequestHandler {
  return pinoHttp({
    logger,
    quietReqLogger: true,
    customAttributeKeys: { reqId: 'requestId' },
    genReqId(req, res) {
      const incoming = req.headers[REQUEST_ID_HEADER];
      const id =
        typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
      res.setHeader(REQUEST_ID_HEADER, id);
      return id;
    },
    customLogLevel(_req, res, err) {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    serializers: {
      // Method + path only: no headers, no query string (may carry tokens or PII).
      req: (req: { id: string; method: string; url: string }) => ({
        id: req.id,
        method: req.method,
        path: redactPath(req.url.split('?')[0] ?? ''),
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
  });
}
