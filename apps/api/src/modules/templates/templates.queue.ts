import { Queue, Worker } from 'bullmq';

import type { Logger } from '../../lib/logger';

// Background generation of interview plans (F08-S4). The API enqueues, a BullMQ worker runs
// TemplatesService.runGeneration. Jobs carry ids only — never job descriptions or other content.

export const TEMPLATE_QUEUE_NAME = 'template-generation';

export interface TemplateGenerationJob {
  orgId: string;
  templateId: string;
}

export interface TemplateQueue {
  enqueue(job: TemplateGenerationJob): Promise<void>;
  close(): Promise<void>;
}

/** BullMQ needs `maxRetriesPerRequest: null` on its connections (blocking commands). */
const connection = (redisUrl: string) => ({ url: redisUrl, maxRetriesPerRequest: null });

export function createBullTemplateQueue(redisUrl: string): TemplateQueue {
  const queue = new Queue<TemplateGenerationJob>(TEMPLATE_QUEUE_NAME, {
    connection: connection(redisUrl),
    defaultJobOptions: {
      // One attempt: the LLM client already retries transient errors, and a failure is shown to
      // the recruiter as FAILED with a "generate again" action.
      attempts: 1,
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 1_000 },
    },
  });
  return {
    async enqueue(job) {
      // jobId = templateId: enqueueing the same template twice is a no-op.
      await queue.add('generate', job, { jobId: job.templateId });
    },
    close: () => queue.close(),
  };
}

export function startTemplateWorker(deps: {
  redisUrl: string;
  concurrency: number;
  logger: Logger;
  handle: (job: TemplateGenerationJob) => Promise<void>;
}): { close: () => Promise<void> } {
  const { redisUrl, concurrency, logger, handle } = deps;
  const worker = new Worker<TemplateGenerationJob>(
    TEMPLATE_QUEUE_NAME,
    async (job) => handle(job.data),
    { connection: connection(redisUrl), concurrency },
  );
  worker.on('failed', (job, err) => {
    // runGeneration records failures itself; this only fires for unexpected crashes.
    logger.error({ templateId: job?.data.templateId, reason: err.name }, 'Template job crashed');
  });
  worker.on('error', (err) => {
    logger.warn({ reason: err.message.replace(/\/\/[^@]*@/, '//***@') }, 'Template worker error');
  });
  return { close: () => worker.close() };
}

/**
 * In-memory queue for tests: records jobs; `drain` runs them with the given handler, the way the
 * worker would. Keeps integration tests deterministic without a running worker.
 */
export function createMemoryTemplateQueue() {
  const jobs: TemplateGenerationJob[] = [];
  return {
    jobs,
    async enqueue(job: TemplateGenerationJob) {
      jobs.push(job);
    },
    async close() {},
    async drain(handle: (job: TemplateGenerationJob) => Promise<void>) {
      while (jobs.length > 0) await handle(jobs.shift()!);
    },
  };
}
