import type { Candidate, CandidateListItem } from '@aiinterviewer/shared';

import { toInterviewInvite } from '../applications/invite-state';

import type { CandidateDetailRow, CandidateListRow } from './candidates.repository';

export function toCandidateListItem(row: CandidateListRow): CandidateListItem {
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    phone: row.phone,
    hasResume: row.resumeFileId !== null,
    applicationCount: row._count.applications,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toCandidate(row: CandidateDetailRow, now: Date): Candidate {
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    phone: row.phone,
    hasResume: row.resumeFileId !== null,
    resume: row.resumeFile
      ? {
          id: row.resumeFile.id,
          originalName: row.resumeFile.originalName,
          mimeType: row.resumeFile.mimeType,
          sizeBytes: row.resumeFile.sizeBytes,
          createdAt: row.resumeFile.createdAt.toISOString(),
        }
      : null,
    resumeText: row.resumeText,
    applications: row.applications.map((a) => ({
      id: a.id,
      status: a.status,
      job: a.job,
      invites: a.invites.map((i) => toInterviewInvite(i, now)),
      consentedAt: a.consents[0]?.acceptedAt.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
