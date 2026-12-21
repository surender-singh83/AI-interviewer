import type { ReviewQueueQuery } from '@aiinterviewer/shared';
import type { Request, Response } from 'express';

import { sendFile } from '../../lib/send-file';
import { getAuth } from '../../middleware/auth';

import { renderReportPdf } from './reports.pdf';
import type { ReportsService } from './reports.service';

type IdParams = { id: string };
type JobParams = { jobId: string };

/** File-name safe ASCII slug of the candidate's name. */
const slug = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase() || 'candidate';

/** Thin HTTP adapter; params and queries are already parsed by `validate(...)`. */
export function createReportsController(service: ReportsService) {
  const summary = async (req: Request, res: Response) => {
    res.json(await service.dashboardSummary(getAuth(req).scope));
  };

  const reviewQueue = async (req: Request, res: Response) => {
    const query = req.query as unknown as Required<ReviewQueueQuery>;
    res.json(await service.reviewQueue(getAuth(req).scope, query));
  };

  const jobResults = async (req: Request<JobParams>, res: Response) => {
    const query = req.query as unknown as Parameters<ReportsService['jobResults']>[2];
    res.json(await service.jobResults(getAuth(req).scope, req.params.jobId, query));
  };

  const report = async (req: Request<IdParams>, res: Response) => {
    res.json(await service.report(getAuth(req).scope, req.params.id));
  };

  const reportPdf = async (req: Request<IdParams>, res: Response) => {
    const data = await service.report(getAuth(req).scope, req.params.id);
    const name = `${data.candidate.firstName} ${data.candidate.lastName}`;
    sendFile(res, {
      data: await renderReportPdf(data),
      mimeType: 'application/pdf',
      originalName: `interview-report-${slug(name)}.pdf`,
    });
  };

  return { summary, reviewQueue, jobResults, report, reportPdf };
}

export type ReportsController = ReturnType<typeof createReportsController>;
