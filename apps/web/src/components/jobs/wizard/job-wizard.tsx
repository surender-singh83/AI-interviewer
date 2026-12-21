'use client';

import type { Job } from '@aiinterviewer/shared';
import { CheckIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { toast } from 'sonner';

import { EmptyState } from '@/components/states/empty-state';
import { PageLoading } from '@/components/states/page-loading';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useCanEditJobs, useJob } from '@/lib/hooks/use-jobs';
import { cn } from '@/lib/utils';

import { BasicsStep } from './basics-step';
import { DescriptionStep } from './description-step';
import { SettingsStep } from './settings-step';
import { SkillsStep } from './skills-step';
import { editStepUrl, nextStep, previousStep, WIZARD_STEPS, type WizardStep } from './steps';

function Stepper({ step, jobId }: { step: WizardStep; jobId?: string }) {
  const current = WIZARD_STEPS.findIndex((s) => s.key === step);
  return (
    <ol className="flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label="Steps">
      {WIZARD_STEPS.map((s, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo';
        const label = (
          <span className="flex items-center gap-2">
            <span
              className={cn(
                'flex size-6 items-center justify-center rounded-full border text-xs font-medium',
                state === 'current' && 'border-primary bg-primary text-primary-foreground',
                state === 'done' && 'border-primary text-primary',
                state === 'todo' && 'text-muted-foreground',
              )}
            >
              {state === 'done' ? <CheckIcon className="size-3.5" /> : i + 1}
            </span>
            <span
              className={cn(
                state === 'todo' && 'text-muted-foreground',
                state === 'current' && 'font-medium',
              )}
            >
              {s.label}
            </span>
          </span>
        );
        return (
          <li key={s.key} aria-current={state === 'current' ? 'step' : undefined}>
            {jobId && state !== 'current' ? (
              <Link href={editStepUrl(jobId, s.key)} className="hover:underline">
                {label}
              </Link>
            ) : (
              label
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Create/edit wizard (F05-S8). Basics creates a DRAFT; each later step saves on "continue",
 * so nothing is lost and the JD upload has a job to attach to. URL: /jobs/[id]/edit?step=…
 */
export function JobWizard({ jobId, step }: { jobId?: string; step: WizardStep }) {
  const router = useRouter();
  const canEdit = useCanEditJobs();
  const { data: job, isPending, error } = useJob(jobId ?? '');
  const loading = !!jobId && isPending;

  function goTo(target: WizardStep | null, saved: Job) {
    if (target) router.push(editStepUrl(saved.id, target));
    else {
      toast.success('Job saved');
      router.push(`/jobs/${saved.id}`);
    }
  }

  const onSaved = (saved: Job) => goTo(nextStep(step), saved);
  const onBack = () => {
    const prev = previousStep(step);
    if (prev && jobId) router.push(editStepUrl(jobId, prev));
  };

  let body: ReactNode;
  if (!canEdit) {
    body = (
      <EmptyState
        title="You can't edit jobs"
        description="Viewers have read-only access. Ask an admin or recruiter to make changes."
      />
    );
  } else if (loading) {
    body = <PageLoading />;
  } else if (jobId && (error || !job)) {
    body = <p className="text-sm text-destructive">{error?.message ?? 'Job not found'}</p>;
  } else if (job?.status === 'ARCHIVED') {
    body = (
      <EmptyState
        title="This job is archived"
        description="Archived jobs are read-only. Unarchive it from the job page to edit it."
        action={
          <Button asChild variant="outline">
            <Link href={`/jobs/${job.id}`}>Back to job</Link>
          </Button>
        }
      />
    );
  } else if (step === 'basics' || !job) {
    body = <BasicsStep job={job} onSaved={onSaved} />;
  } else if (step === 'description') {
    body = <DescriptionStep key={job.id} job={job} onSaved={onSaved} onBack={onBack} />;
  } else if (step === 'skills') {
    body = <SkillsStep key={job.id} job={job} onSaved={onSaved} onBack={onBack} />;
  } else {
    body = <SettingsStep key={job.id} job={job} onSaved={onSaved} onBack={onBack} />;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-1">
        <Link
          href={job ? `/jobs/${job.id}` : '/jobs'}
          className="text-sm text-muted-foreground hover:underline"
        >
          ← {job ? job.title : 'Jobs'}
        </Link>
        <h1 className="text-2xl font-semibold">{job ? 'Edit job' : 'New job'}</h1>
      </div>
      <Stepper step={job ? step : 'basics'} jobId={job?.id} />
      <Card>
        <CardHeader>
          <CardTitle>
            {WIZARD_STEPS.find((s) => s.key === (job ? step : 'basics'))?.label}
          </CardTitle>
        </CardHeader>
        <CardContent>{body}</CardContent>
      </Card>
    </div>
  );
}
