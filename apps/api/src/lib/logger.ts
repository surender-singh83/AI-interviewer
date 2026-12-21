import { createRequire } from 'node:module';

import { pino, type DestinationStream, type Logger } from 'pino';

import type { AppConfig } from '../config';

import { redactPii, redactString } from './redact';

export type { Logger };

/** pino-pretty is a dev dependency: production images run development mode with JSON logs. */
function prettyAvailable(): boolean {
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

/**
 * JSON logs in production/test, pretty logs in development. Pass `destination` to capture output
 * (tests). Candidate PII must never be logged: besides the auth headers, every record and message
 * passes through `redactPii` (F12-S3), which masks PII field names and strips emails / phones.
 */
export function createLogger(
  config: Pick<AppConfig, 'logLevel' | 'nodeEnv'>,
  destination?: DestinationStream,
): Logger {
  const options = {
    level: config.logLevel,
    base: { service: 'api' },
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      censor: '[REDACTED]',
    },
    formatters: {
      log: (object: Record<string, unknown>) => redactPii(object) as Record<string, unknown>,
    },
    hooks: {
      logMethod(this: Logger, args: unknown[], method: (...a: unknown[]) => void) {
        method.apply(
          this,
          args.map((a) => (typeof a === 'string' ? redactString(a) : a)),
        );
      },
    },
  };

  if (destination) return pino(options, destination);

  if (config.nodeEnv === 'development' && prettyAvailable()) {
    return pino({
      ...options,
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:HH:MM:ss.l',
          ignore: 'pid,hostname,service',
        },
      },
    });
  }

  return pino(options);
}
