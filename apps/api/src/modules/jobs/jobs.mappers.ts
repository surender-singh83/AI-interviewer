import {
  DEFAULT_INTERVIEW_SETTINGS,
  type Job,
  type JobInterviewSettings,
  type JobListItem,
} from '@aiinterviewer/shared';

import type { JobDetailRow, JobListRow } from './jobs.repository';

export function toJobListItem(row: JobListRow): JobListItem {
  return {
    id: row.id,
    title: row.title,
    department: row.department,
    location: row.location,
    employmentType: row.employmentType,
    seniority: row.seniority,
    status: row.status,
    skillCount: row._count.skills,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toJob(row: JobDetailRow): Job {
  const settings: JobInterviewSettings = row.settings
    ? {
        durationMinutes: row.settings.durationMinutes,
        maxQuestions: row.settings.maxQuestions,
        language: row.settings.language as JobInterviewSettings['language'],
        difficulty: row.settings.difficulty,
        allowFollowUps: row.settings.allowFollowUps,
      }
    : DEFAULT_INTERVIEW_SETTINGS;

  return {
    id: row.id,
    title: row.title,
    department: row.department,
    location: row.location,
    employmentType: row.employmentType,
    seniority: row.seniority,
    status: row.status,
    descriptionText: row.descriptionText,
    skills: row.skills.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      weight: s.weight,
      mustHave: s.mustHave,
    })),
    settings,
    jdFile: row.jdFile
      ? {
          id: row.jdFile.id,
          originalName: row.jdFile.originalName,
          mimeType: row.jdFile.mimeType,
          sizeBytes: row.jdFile.sizeBytes,
          createdAt: row.jdFile.createdAt.toISOString(),
        }
      : null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
