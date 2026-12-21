import { randomUUID } from 'node:crypto';

import { Queue, Worker } from 'bullmq';

import type { Logger } from '../../lib/logger';
import type { Redis } from '../../lib/redis';

// F12-S8 — nightly retention purge. One BullMQ job scheduler (a cron pattern, single schedule in
// Redis however many processes start it) and a Redis lock so two purges never overlap.

export const RETENTION_QUEUE_NAME = 'data-retention';
const SCHEDULER_ID = 'data-retention-purge';
const LOCK_KEY = 'data-retention:lock';
const LOCK_TTL_MS = 60 * 60_000;
const RELEASE_LOCK_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

const connection = (redisUrl: string) => ({ url: redisUrl, maxRetriesPerRequest: null });

export function startRetentionJob(deps: {
  redisUrl: string;
  redis: Pick<Redis, 'set' | 'eval'>;
  /** Cron pattern in UTC, e.g. `0 3 * * *` (03:00 every night). */
  cron: string;
  logger: Logger;
  purge: () => Promise<{ organisations: number; erased: number; failed: number }>;
}): { ready: Promise<void>; close: () => Promise<void> } {
  const { redisUrl, redis, cron, logger, purge } = deps;
  const queue = new Queue(RETENTION_QUEUE_NAME, {
    connection: connection(redisUrl),
    defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: { count: 30 } },
  });
  const worker = new Worker(
    RETENTION_QUEUE_NAME,
    async () => {
      const token = randomUUID();
      const locked = await redis.set(LOCK_KEY, token, 'PX', LOCK_TTL_MS, 'NX');
      if (!locked) return { skipped: true };
      try {
        const result = await purge();
        logger.info(result, 'Retention purge finished');
        return result;
      } finally {
        await redis.eval(RELEASE_LOCK_SCRIPT, 1, LOCK_KEY, token);
      }
    },
    { connection: connection(redisUrl), concurrency: 1 },
  );
  worker.on('failed', (_job, err) => {
    logger.error({ reason: err.name }, 'Retention purge crashed');
  });
  worker.on('error', (err) => {
    logger.warn({ reason: err.message.replace(/\/\/[^@]*@/, '//***@') }, 'Retention worker error');
  });

  const ready = queue
    .upsertJobScheduler(SCHEDULER_ID, { pattern: cron, tz: 'UTC' }, { name: 'purge' })
    .then(() => undefined)
    .catch((err: unknown) => {
      logger.error(
        { reason: err instanceof Error ? err.name : 'unknown' },
        'Could not schedule the retention purge',
      );
    });

  return {
    ready,
    async close() {
      await worker.close();
      await queue.close();
    },
  };
}
