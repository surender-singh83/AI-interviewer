import { Redis } from 'ioredis';

import type { Logger } from './logger';

export { Redis };

const MAX_RECONNECT_DELAY_MS = 5_000;

/**
 * Creates the shared Redis client (cache, rate limits). server.ts creates one per process.
 * BullMQ workers (F08+) open their own connections with `maxRetriesPerRequest: null`.
 *
 * Reconnects forever with capped backoff. The offline queue is disabled so commands fail fast
 * while Redis is down instead of piling up — callers (e.g. /health/ready) see the outage.
 */
export function createRedisClient(url: string, logger: Logger): Redis {
  const redis = new Redis(url, {
    connectTimeout: 5_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: (attempt) => Math.min(attempt * 200, MAX_RECONNECT_DELAY_MS),
  });

  let wasConnected = false;
  redis.on('ready', () => {
    wasConnected = true;
    logger.info('Redis connected');
  });
  redis.on('error', (err: Error) => {
    // Only the message: connection errors can embed the URL (and its password).
    logger.warn({ reason: err.message.replace(/\/\/[^@]*@/, '//***@') }, 'Redis connection error');
  });
  redis.on('reconnecting', (delayMs: number) => {
    if (wasConnected) logger.warn({ delayMs }, 'Redis reconnecting');
  });

  return redis;
}
