'use client';

import { jobOpenBlockers } from '@aiinterviewer/shared';
import { DownloadIcon } from 'lucide-react';
import Link from 'next/link';

import { FormAlert } from '@/components/form/form-alert';
import { EmptyState } from '@/components/states/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { jobDescriptionFileUrl } from '@/lib/api';
import { useCanEditJobs, useJob } from '@/lib/hooks/use-jobs';
import {
  DIFFICULTY_LABELS,
  LANGUAGE_LABELS,
  SKILL_CATEGORY_LABELS,
  SKILL_WEIGHT_LABELS,
} from '@/lib/jobs/labels';

function WeightDots({ weight }: { weight: number }) {
  return (
    <span className="inline-flex items-center gap-1" title={SKILL_WEIGHT_LABELS[weight]}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={
            i <= weight ? 'size-2 rounded-full bg-primary' : 'size-2 rounded-full bg-muted'
          }
        />
      ))}
      <span className="sr-only">{SKILL_WEIGHT_LABELS[weight]}</span>
    </span>
  );
}

const sizeLabel = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Overview tab: description, skills with weights, interview settings (F05-S9). */
export function JobOverview({ jobId }: { jobId: string }) {
  const { data: job, isPending } = useJob(jobId);
  const canEdit = useCanEditJobs();

  if (isPending) return <Skeleton className="h-96 w-full" />;
  if (!job) return null;

  const editable = canEdit && job.status !== 'ARCHIVED';
  const blockers = job.status === 'DRAFT' ? jobOpenBlockers(job) : [];
  const editLink = (step: string, label = 'Edit') =>
    editable ? (
      <CardAction>
        <Button variant="ghost" size="sm" asChild>
          <Link href={`/jobs/${job.id}/edit?step=${step}`}>{label}</Link>
        </Button>
      </CardAction>
    ) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-6">
        {blockers.length > 0 && (
          <FormAlert>Before this job can be opened: {blockers.join(', ').toLowerCase()}.</FormAlert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Description</CardTitle>
            {editLink('description')}
          </CardHeader>
          <CardContent className="space-y-4">
            {job.descriptionText ? (
              <p className="text-sm leading-relaxed whitespace-pre-wrap">{job.descriptionText}</p>
            ) : (
              <p className="text-sm text-muted-foreground">No description yet.</p>
            )}
            {job.jdFile && (
              <a
                href={jobDescriptionFileUrl(job.id)}
                className="inline-flex items-center gap-2 text-sm text-primary hover:underline"
              >
                <DownloadIcon className="size-4" />
                {job.jdFile.originalName} ({sizeLabel(job.jdFile.sizeBytes)})
              </a>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Skills ({job.skills.length})</CardTitle>
            {editLink('skills')}
          </CardHeader>
          <CardContent>
            {job.skills.length === 0 ? (
              <EmptyState
                title="No skills yet"
                description="Skills decide what the interview asks and how answers are scored."
                className="py-8"
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Skill</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Weight</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {job.skills.map((skill) => (
                    <TableRow key={skill.id}>
                      <TableCell className="font-medium">
                        {skill.name}
                        {skill.mustHave && (
                          <Badge variant="outline" className="ml-2">
                            Must-have
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>{SKILL_CATEGORY_LABELS[skill.category]}</TableCell>
                      <TableCell>
                        <WeightDots weight={skill.weight} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle>Interview settings</CardTitle>
          {editLink('settings')}
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <dt className="text-muted-foreground">Duration</dt>
            <dd>{job.settings.durationMinutes} min</dd>
            <dt className="text-muted-foreground">Max questions</dt>
            <dd>{job.settings.maxQuestions}</dd>
            <dt className="text-muted-foreground">Language</dt>
            <dd>{LANGUAGE_LABELS[job.settings.language] ?? job.settings.language}</dd>
            <dt className="text-muted-foreground">Difficulty</dt>
            <dd>{DIFFICULTY_LABELS[job.settings.difficulty]}</dd>
            <dt className="text-muted-foreground">Follow-ups</dt>
            <dd>{job.settings.allowFollowUps ? 'Allowed' : 'Off'}</dd>
            {job.createdBy && (
              <>
                <dt className="text-muted-foreground">Created by</dt>
                <dd className="truncate">{job.createdBy.name}</dd>
              </>
            )}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
