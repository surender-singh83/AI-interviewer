'use client';

import { EMPLOYMENT_TYPES, jobBasicsSchema, SENIORITIES, type Job } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';

import { FormAlert } from '@/components/form/form-alert';
import { SelectField } from '@/components/form/select-field';
import { TextField } from '@/components/form/text-field';
import { Form } from '@/components/ui/form';
import { applyFormError } from '@/lib/api';
import { useCreateJob, useUpdateJob } from '@/lib/hooks/use-jobs';
import { EMPLOYMENT_TYPE_LABELS, SENIORITY_LABELS, toOptions } from '@/lib/jobs/labels';

import { StepActions } from './step-actions';

type Values = z.input<typeof jobBasicsSchema>;

/** Step 1. Creating a job saves it as a DRAFT here, so later steps (and JD upload) have an id. */
export function BasicsStep({ job, onSaved }: { job?: Job; onSaved: (job: Job) => void }) {
  const create = useCreateJob();
  const update = useUpdateJob(job?.id ?? '');
  const form = useForm<Values, unknown, z.output<typeof jobBasicsSchema>>({
    resolver: zodResolver(jobBasicsSchema),
    defaultValues: {
      title: job?.title ?? '',
      department: job?.department ?? '',
      location: job?.location ?? '',
      employmentType: job?.employmentType ?? 'FULL_TIME',
      seniority: job?.seniority ?? 'MID',
    },
  });
  const pending = create.isPending || update.isPending;

  return (
    <Form {...form}>
      <form
        noValidate
        className="grid gap-5"
        onSubmit={form.handleSubmit((values) => {
          const callbacks = {
            onSuccess: onSaved,
            onError: (err: Error) => applyFormError(err, form.setError),
          };
          if (job) update.mutate(values, callbacks);
          else create.mutate(values, callbacks);
        })}
      >
        <FormAlert>{form.formState.errors.root?.message}</FormAlert>
        <TextField
          control={form.control}
          name="title"
          label="Job title"
          placeholder="e.g. Senior Backend Engineer"
          autoFocus
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            control={form.control}
            name="department"
            label="Department (optional)"
            placeholder="e.g. Engineering"
          />
          <TextField
            control={form.control}
            name="location"
            label="Location (optional)"
            placeholder="e.g. Remote, Bengaluru"
          />
          <SelectField
            control={form.control}
            name="seniority"
            label="Seniority"
            options={toOptions(SENIORITY_LABELS, SENIORITIES)}
          />
          <SelectField
            control={form.control}
            name="employmentType"
            label="Employment type"
            options={toOptions(EMPLOYMENT_TYPE_LABELS, EMPLOYMENT_TYPES)}
          />
        </div>
        <StepActions
          pending={pending}
          submitLabel={job ? 'Save & continue' : 'Create draft & continue'}
        />
      </form>
    </Form>
  );
}
