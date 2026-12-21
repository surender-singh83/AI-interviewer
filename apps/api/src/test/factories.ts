import { randomUUID } from 'node:crypto';

import type { UserRole, UserStatus } from '@aiinterviewer/shared';

import { hashPassword } from '../lib/password';
import type { PrismaClient } from '../lib/prisma';

// Test data factories (F13-S3). Demo data only — example.com addresses, no real people.

export const DEFAULT_PASSWORD = 'correct-horse-battery';

let passwordHash: Promise<string> | undefined;
/** Hashing is deliberately slow; reuse one hash of DEFAULT_PASSWORD across a test file. */
function defaultPasswordHash(): Promise<string> {
  passwordHash ??= hashPassword(DEFAULT_PASSWORD);
  return passwordHash;
}

function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

export async function createOrg(prisma: PrismaClient, name = `Acme ${uniqueSuffix()}`) {
  return prisma.organization.create({ data: { name } });
}

export async function createUser(
  prisma: PrismaClient,
  input: {
    orgId: string;
    role?: UserRole;
    status?: UserStatus;
    email?: string;
    name?: string;
    password?: string;
  },
) {
  const suffix = uniqueSuffix();
  return prisma.user.create({
    data: {
      orgId: input.orgId,
      role: input.role ?? 'RECRUITER',
      status: input.status ?? 'ACTIVE',
      email: input.email ?? `user.${suffix}@example.com`,
      name: input.name ?? `Test User ${suffix}`,
      passwordHash: input.password
        ? await hashPassword(input.password)
        : await defaultPasswordHash(),
    },
  });
}

/** An organisation with one user per role — the usual starting point for permission tests. */
export async function createOrgWithTeam(prisma: PrismaClient, name?: string) {
  const org = await createOrg(prisma, name);
  const [admin, recruiter, viewer] = await Promise.all([
    createUser(prisma, { orgId: org.id, role: 'ADMIN' }),
    createUser(prisma, { orgId: org.id, role: 'RECRUITER' }),
    createUser(prisma, { orgId: org.id, role: 'VIEWER' }),
  ]);
  return { org, admin, recruiter, viewer };
}

/** A job with sensible defaults; pass `status: 'OPEN'` etc. to start elsewhere in the lifecycle. */
export async function createJob(
  prisma: PrismaClient,
  input: {
    orgId: string;
    createdById?: string;
    title?: string;
    status?: 'DRAFT' | 'OPEN' | 'CLOSED' | 'ARCHIVED';
    descriptionText?: string;
    skills?: {
      name: string;
      weight?: number;
      mustHave?: boolean;
      category?: 'TECHNICAL' | 'BEHAVIORAL' | 'DOMAIN';
    }[];
    settings?: { durationMinutes?: number; maxQuestions?: number; allowFollowUps?: boolean };
  },
) {
  return prisma.job.create({
    data: {
      orgId: input.orgId,
      createdById: input.createdById,
      title: input.title ?? `Backend Engineer ${uniqueSuffix()}`,
      seniority: 'SENIOR',
      status: input.status ?? 'DRAFT',
      descriptionText: input.descriptionText ?? 'Build and run our TypeScript APIs.',
      skills: {
        create: (input.skills ?? [{ name: 'TypeScript' }]).map((s, position) => ({
          name: s.name,
          category: s.category ?? 'TECHNICAL',
          weight: s.weight ?? 3,
          mustHave: s.mustHave ?? false,
          position,
        })),
      },
      settings: { create: input.settings ?? {} },
    },
  });
}

/** A demo candidate (example.com address). */
export async function createCandidate(
  prisma: PrismaClient,
  input: { orgId: string; firstName?: string; lastName?: string; email?: string },
) {
  const suffix = uniqueSuffix();
  return prisma.candidate.create({
    data: {
      orgId: input.orgId,
      firstName: input.firstName ?? 'Jane',
      lastName: input.lastName ?? 'Doe',
      email: input.email ?? `jane.doe.${suffix}@example.com`,
    },
  });
}

/** A candidate in a job's pipeline (status NEW unless given). */
export async function createApplication(
  prisma: PrismaClient,
  input: {
    orgId: string;
    jobId: string;
    candidateId?: string;
    status?: 'NEW' | 'INVITED' | 'IN_PROGRESS' | 'COMPLETED' | 'EVALUATED' | 'REJECTED';
  },
) {
  const candidateId = input.candidateId ?? (await createCandidate(prisma, input)).id;
  return prisma.application.create({
    data: {
      orgId: input.orgId,
      jobId: input.jobId,
      candidateId,
      status: input.status ?? 'NEW',
    },
  });
}

/**
 * An interview template version for a job (APPROVED unless given; no rubric). `sections` gives the
 * number of questions per section, e.g. `[1, 2]` → section 1 with Q1, section 2 with Q2 and Q3
 * (10 minutes each). Without it the template has no sections.
 */
export async function createTemplate(
  prisma: PrismaClient,
  input: {
    orgId: string;
    jobId: string;
    version?: number;
    status?: 'GENERATING' | 'FAILED' | 'DRAFT' | 'APPROVED' | 'SUPERSEDED';
    sections?: number[];
  },
) {
  const status = input.status ?? 'APPROVED';
  let questionNo = 0;
  return prisma.interviewTemplate.create({
    data: {
      orgId: input.orgId,
      jobId: input.jobId,
      version: input.version ?? 1,
      status,
      approvedAt: status === 'APPROVED' || status === 'SUPERSEDED' ? new Date() : null,
      sections: {
        create: (input.sections ?? []).map((count, s) => ({
          order: s + 1,
          title: `Section ${s + 1}`,
          timeBudgetMinutes: 10,
          questions: {
            create: Array.from({ length: count }, (_, q) => {
              questionNo += 1;
              return {
                order: q + 1,
                text: `Demo question ${questionNo}?`,
                intent: `Demo intent ${questionNo}.`,
                difficulty: 'MEDIUM' as const,
                expectedSignals: ['A concrete example'],
                followUpHints: [],
              };
            }),
          },
        })),
      },
    },
  });
}

/** Sections and questions of a template in interview order (for assertions). */
export async function templateQuestions(prisma: PrismaClient, templateId: string) {
  const sections = await prisma.templateSection.findMany({
    where: { templateId },
    orderBy: { order: 'asc' },
    include: { questions: { orderBy: { order: 'asc' } } },
  });
  return { sections, questions: sections.flatMap((s) => s.questions) };
}

/** An interview invite for an application (unused, valid for a week; random token hash). */
export async function createInvite(prisma: PrismaClient, input: { applicationId: string }) {
  return prisma.interviewInvite.create({
    data: {
      applicationId: input.applicationId,
      tokenHash: `test-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      sentAt: new Date(),
    },
  });
}

/** A live interview session (F09) for an application; creates its invite when not given. */
export async function createInterviewSession(
  prisma: PrismaClient,
  input: {
    orgId: string;
    applicationId: string;
    templateId: string;
    inviteId?: string;
    status?: 'NOT_STARTED' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'ABANDONED' | 'TERMINATED';
  },
) {
  const inviteId =
    input.inviteId ?? (await createInvite(prisma, { applicationId: input.applicationId })).id;
  return prisma.interviewSession.create({
    data: {
      orgId: input.orgId,
      applicationId: input.applicationId,
      inviteId,
      templateId: input.templateId,
      durationMinutes: 30,
      allowFollowUps: true,
      status: input.status ?? 'NOT_STARTED',
    },
  });
}
