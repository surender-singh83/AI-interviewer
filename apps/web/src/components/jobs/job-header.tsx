'use client';

import { JOB_STATUS_TRANSITIONS, jobOpenBlockers, type JobStatus } from '@aiinterviewer/shared';
import { PencilIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useCanEditJobs, useChangeJobStatus, useJob } from '@/lib/hooks/use-jobs';
import {
  EMPLOYMENT_TYPE_LABELS,
  JOB_STATUS_BADGE,
  JOB_STATUS_LABELS,
  SENIORITY_LABELS,
  statusActionLabel,
} from '@/lib/jobs/labels';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '', label: 'Overview' },
  { href: '/template', label: 'Template' },
  { href: '/candidates', label: 'Candidates' },
  { href: '/results', label: 'Results' },
] as const;

/** Title, status, lifecycle actions and tab navigation shared by every /jobs/[id] tab (S9). */
export function JobHeader({ jobId }: { jobId: string }) {
  const pathname = usePathname();
  const { data: job, isPending, error } = useJob(jobId);
  const canEdit = useCanEditJobs();
  const changeStatus = useChangeJobStatus(jobId);

  if (isPending) return <Skeleton className="h-28 w-full" />;
  if (error || !job) {
    return (
      <div className="space-y-2">
        <Link href="/jobs" className="text-sm text-muted-foreground hover:underline">
          ← Jobs
        </Link>
        <p className="text-sm text-destructive">{error?.message ?? 'Job not found'}</p>
      </div>
    );
  }

  const blockers = jobOpenBlockers(job);
  const actions = JOB_STATUS_TRANSITIONS[job.status];

  function move(to: JobStatus) {
    changeStatus.mutate(to, {
      onSuccess: (updated) =>
        toast.success(`Job is now ${JOB_STATUS_LABELS[updated.status].toLowerCase()}`),
      onError: (err) => toast.error(err.message),
    });
  }

  return (
    <div className="space-y-4">
      <Link href="/jobs" className="text-sm text-muted-foreground hover:underline">
        ← Jobs
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold break-words">{job.title}</h1>
            <Badge variant={JOB_STATUS_BADGE[job.status]}>{JOB_STATUS_LABELS[job.status]}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {[
              SENIORITY_LABELS[job.seniority],
              EMPLOYMENT_TYPE_LABELS[job.employmentType],
              job.department,
              job.location,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {job.status !== 'ARCHIVED' && (
              <Button variant="outline" asChild>
                <Link href={`/jobs/${job.id}/edit?step=basics`}>
                  <PencilIcon />
                  Edit
                </Link>
              </Button>
            )}
            {actions.map((to) => {
              const blocked = to === 'OPEN' && blockers.length > 0;
              return (
                <Button
                  key={to}
                  variant={to === 'OPEN' ? 'default' : 'outline'}
                  disabled={changeStatus.isPending || blocked}
                  title={blocked ? blockers.join('. ') : undefined}
                  onClick={() => move(to)}
                >
                  {statusActionLabel(job.status, to)}
                </Button>
              );
            })}
          </div>
        )}
      </div>

      <nav aria-label="Job sections" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map((tab) => {
          const href = `/jobs/${job.id}${tab.href}`;
          const active = pathname === href;
          return (
            <Link
              key={tab.label}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                '-mb-px border-b-2 border-transparent px-3 py-2 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground',
                active && 'border-primary text-foreground',
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
