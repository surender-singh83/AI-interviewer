import { randomUUID } from 'node:crypto';

import { Queue, Worker } from 'bullmq';

import type { Logger } from '../../lib/logger';
import type { Redis } from '../../lib/redis';

// F09-S7 — scheduled session timers. One repeating BullMQ job runs `SessionsService.sweep` every
// `intervalSeconds`. BullMQ's job scheduler keeps a single schedule in Redis however many API or
// worker processes start it; a Redis lock keeps two sweeps from ever running at once.
// The job carries no data: the sweep reads what is due from the database.

export const SESSION_TIMERS_QUEUE_NAME = 'session-timers';
const SCHEDULER_ID = 'session-timers-sweep';

const SWEEP_LOCK_KEY = 'session-timers:sweep-lock';
/** Longer than any sweep should take; it only matters if a process dies mid-sweep. */
const SWEEP_LOCK_TTL_MS = 5 * 60_000;
/** Deletes the lock only if this run still holds it. */
const RELEASE_LOCK_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

const connection = (redisUrl: string) => ({ url: redisUrl, maxRetriesPerRequest: null });

export function startSessionTimers(deps: {
  redisUrl: string;
  /** App Redis client, for the sweep lock. */
  redis: Pick<Redis, 'set' | 'eval'>;
  intervalSeconds: number;
  logger: Logger;
  sweep: () => Promise<{ checked: number; actions: number; failed: number }>;
}): { ready: Promise<void>; close: () => Promise<void> } {
  const { redisUrl, redis, intervalSeconds, logger, sweep } = deps;
  const queue = new Queue(SESSION_TIMERS_QUEUE_NAME, {
    connection: connection(redisUrl),
    defaultJobOptions: {
      // A failed sweep is simply replaced by the next one.
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: { count: 100 },
    },
  });
  const worker = new Worker(
    SESSION_TIMERS_QUEUE_NAME,
    async () => {
      // The scheduler queues the next run as soon as this one starts, so a sweep slower than the
      // interval (closing messages wait for the model) could overlap one in another process.
      // A short Redis lock skips the overlapping run instead; the next one catches up.
      const token = randomUUID();
      const locked = await redis.set(SWEEP_LOCK_KEY, token, 'PX', SWEEP_LOCK_TTL_MS, 'NX');
      if (!locked) return { skipped: true };
      try {
        const result = await sweep();
        if (result.actions > 0 || result.failed > 0) logger.info(result, 'Session timer sweep');
        return result;
      } finally {
        await redis.eval(RELEASE_LOCK_SCRIPT, 1, SWEEP_LOCK_KEY, token);
      }
    },
    { connection: connection(redisUrl), concurrency: 1 },
  );
  worker.on('failed', (_job, err) => {
    logger.error({ reason: err.name }, 'Session timer sweep crashed');
  });
  worker.on('error', (err) => {
    logger.warn(
      { reason: err.message.replace(/\/\/[^@]*@/, '//***@') },
      'Session timer worker error',
    );
  });

  // Upsert: a restart with a new interval replaces the schedule instead of adding a second one.
  const ready = queue
    .upsertJobScheduler(SCHEDULER_ID, { every: intervalSeconds * 1000 }, { name: 'sweep' })
    .then(() => undefined)
    .catch((err: unknown) => {
      logger.error(
        { reason: err instanceof Error ? err.name : 'unknown' },
        'Could not schedule session timers',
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
