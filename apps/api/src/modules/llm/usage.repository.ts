import type { PrismaClient } from '../../lib/prisma';
import { scoped, type TenantScope } from '../../lib/tenant';

export interface LlmCallRecord {
  /** Assigned by LlmService so callers can link to the call (e.g. a generated template). */
  id: string;
  orgId: string;
  interviewSessionId: string | null;
  feature: string;
  promptId: string;
  promptVersion: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  latencyMs: number;
  status: 'OK' | 'ERROR';
  errorCode: string | null;
}

/** LlmCall rows (F07-S7): written by LlmService, read for budgets and usage reports. */
export function createLlmUsageRepository(prisma: PrismaClient) {
  return {
    async record(call: LlmCallRecord): Promise<void> {
      await prisma.llmCall.create({ data: call });
    },

    /**
     * Tokens that count toward the budget since `from`: input + output. Cache reads are billed
     * at a fraction of normal input and are not counted.
     */
    async tokensSince(orgId: string, from: Date): Promise<number> {
      const { _sum } = await prisma.llmCall.aggregate({
        where: { orgId, createdAt: { gte: from } },
        _sum: { inputTokens: true, outputTokens: true },
      });
      return (_sum.inputTokens ?? 0) + (_sum.outputTokens ?? 0);
    },

    /** Per-feature/model totals for one organisation in [from, to). */
    async summary(scope: TenantScope, from: Date, to: Date) {
      const rows = await prisma.llmCall.groupBy({
        by: ['feature', 'model', 'status'],
        where: scoped(scope, { createdAt: { gte: from, lt: to } }),
        _count: { _all: true },
        _sum: {
          inputTokens: true,
          outputTokens: true,
          cacheReadTokens: true,
          cacheWriteTokens: true,
          latencyMs: true,
        },
      });
      return rows.map((r) => ({
        feature: r.feature,
        model: r.model,
        status: r.status,
        calls: r._count._all,
        inputTokens: r._sum.inputTokens ?? 0,
        outputTokens: r._sum.outputTokens ?? 0,
        cacheReadTokens: r._sum.cacheReadTokens ?? 0,
        cacheWriteTokens: r._sum.cacheWriteTokens ?? 0,
        totalLatencyMs: r._sum.latencyMs ?? 0,
      }));
    },
  };
}

export type LlmUsageRepository = Pick<
  ReturnType<typeof createLlmUsageRepository>,
  'record' | 'tokensSince'
>;
export type LlmUsageReportRepository = ReturnType<typeof createLlmUsageRepository>;
