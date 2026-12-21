import type { Application } from '@aiinterviewer/shared';

import type { ApplicationRow } from './applications.repository';
import { toInterviewInvite } from './invite-state';

export function toApplication(row: ApplicationRow, now: Date): Application {
  const invite = row.invites[0];
  return {
    id: row.id,
    jobId: row.jobId,
    status: row.status,
    candidate: {
      id: row.candidate.id,
      firstName: row.candidate.firstName,
      lastName: row.candidate.lastName,
      email: row.candidate.email,
      hasResume: row.candidate.resumeFileId !== null,
    },
    invite: invite ? toInterviewInvite(invite, now) : null,
    consentedAt: row.consents[0]?.acceptedAt.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
