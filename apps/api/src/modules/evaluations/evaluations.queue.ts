import { Queue, Worker } from 'bullmq';

import type { Logger } from '../../lib/logger';

// Evaluation jobs (F10). F09-S14 queues one when an interview completes; a re-run (F10-S8) queues
// one for its own evaluation row. The worker (F10-S7) runs the scoring pipeline. Jobs carry ids
// only: never transcripts or other candidate data.

export const EVALUATION_QUEUE_NAME = 'interview-evaluation';

export interface EvaluationJob {
  orgId: string;
  sessionId: string;
  /** Set for a re-run: the PENDING evaluation to fill. Absent: the automatic first evaluation. */
  evaluationId?: string;
}

/** Passed to the handler so it knows whether a failure will be retried. */
export interface EvaluationAttempt {
  finalAttempt: boolean;
}

export type EvaluationHandler = (job: EvaluationJob, attempt: EvaluationAttempt) => Promise<void>;

export const EVALUATION_ATTEMPTS = 3;

/** One job per evaluation: the session for the automatic run, the evaluation for a re-run. */
export const evaluationJobId = (job: EvaluationJob) => job.evaluationId ?? job.sessionId;

export interface EvaluationQueue {
  enqueue(job: EvaluationJob): Promise<void>;
  close(): Promise<void>;
}

/** BullMQ needs `maxRetriesPerRequest: null` on its connections (blocking commands). */
const connection = (redisUrl: string) => ({ url: redisUrl, maxRetriesPerRequest: null });

export function createBullEvaluationQueue(redisUrl: string): EvaluationQueue {
  const queue = new Queue<EvaluationJob>(EVALUATION_QUEUE_NAME, {
    connection: connection(redisUrl),
    defaultJobOptions: {
      // Evaluation calls the model several times; F10-S7 records failures itself.
      attempts: EVALUATION_ATTEMPTS,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 1_000 },
    },
  });
  return {
    async enqueue(job) {
      // Queueing the same evaluation twice (retry, sweep) is a no-op.
      await queue.add('evaluate', job, { jobId: evaluationJobId(job) });
    },
    close: () => queue.close(),
  };
}

export function startEvaluationWorker(deps: {
  redisUrl: string;
  concurrency: number;
  logger: Logger;
  handle: EvaluationHandler;
}): { close: () => Promise<void> } {
  const { redisUrl, concurrency, logger, handle } = deps;
  const worker = new Worker<EvaluationJob>(
    EVALUATION_QUEUE_NAME,
    async (job) =>
      handle(job.data, {
        finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? EVALUATION_ATTEMPTS),
      }),
    // Scoring makes several long model calls.
    { connection: connection(redisUrl), concurrency, lockDuration: 5 * 60_000 },
  );
  worker.on('failed', (job, err) => {
    logger.warn(
      { sessionId: job?.data.sessionId, attemptsMade: job?.attemptsMade, reason: err.name },
      'Evaluation attempt failed',
    );
  });
  worker.on('error', (err) => {
    logger.warn({ reason: err.message.replace(/\/\/[^@]*@/, '//***@') }, 'Evaluation worker error');
  });
  return { close: () => worker.close() };
}

/** In-memory queue for tests: records jobs (once per job id, like BullMQ) and runs them on drain. */
export function createMemoryEvaluationQueue() {
  const jobs: EvaluationJob[] = [];
  let failNext = 0;
  return {
    jobs,
    /** Makes the next `n` enqueue calls fail (Redis down). */
    failNextEnqueues(n: number) {
      failNext = n;
    },
    async enqueue(job: EvaluationJob) {
      if (failNext > 0) {
        failNext -= 1;
        throw new Error('Queue unavailable');
      }
      if (!jobs.some((j) => evaluationJobId(j) === evaluationJobId(job))) jobs.push(job);
    },
    async close() {},
    /**
     * Runs queued jobs the way the worker would, with up to EVALUATION_ATTEMPTS tries each.
     * Returns how many jobs failed every attempt.
     */
    async drain(handle: EvaluationHandler): Promise<number> {
      let failed = 0;
      while (jobs.length > 0) {
        const job = jobs.shift()!;
        for (let attempt = 1; attempt <= EVALUATION_ATTEMPTS; attempt += 1) {
          try {
            await handle(job, { finalAttempt: attempt === EVALUATION_ATTEMPTS });
            break;
          } catch {
            if (attempt === EVALUATION_ATTEMPTS) failed += 1;
          }
        }
      }
      return failed;
    },
  };
}
