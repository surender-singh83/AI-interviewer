'use client';

import {
  INTERVIEW_DIFFICULTIES,
  INTERVIEW_LANGUAGES,
  jobInterviewSettingsSchema,
  type Job,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { CheckboxField } from '@/components/form/checkbox-field';
import { FormAlert } from '@/components/form/form-alert';
import { SelectField } from '@/components/form/select-field';
import { TextField } from '@/components/form/text-field';
import { Form } from '@/components/ui/form';
import { applyFormError } from '@/lib/api';
import { useUpdateJob } from '@/lib/hooks/use-jobs';
import { DIFFICULTY_LABELS, LANGUAGE_LABELS, toOptions } from '@/lib/jobs/labels';

import { StepActions } from './step-actions';

const schema = z.object({ settings: jobInterviewSettingsSchema });
type Values = z.input<typeof schema>;

/** Step 4: how the AI should run the interview for this job. */
export function SettingsStep({
  job,
  onSaved,
  onBack,
}: {
  job: Job;
  onSaved: (job: Job) => void;
  onBack: () => void;
}) {
  const update = useUpdateJob(job.id);
  const form = useForm<Values, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { settings: job.settings },
  });

  return (
    <Form {...form}>
      <form
        noValidate
        className="grid gap-5"
        onSubmit={form.handleSubmit((values) =>
          update.mutate(values, {
            onSuccess: onSaved,
            onError: (err) => applyFormError(err, form.setError),
          }),
        )}
      >
        <FormAlert>{form.formState.errors.root?.message}</FormAlert>
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            control={form.control}
            name="settings.durationMinutes"
            label="Duration (minutes)"
            type="number"
            min={10}
            max={120}
            description="10–120 minutes."
          />
          <TextField
            control={form.control}
            name="settings.maxQuestions"
            label="Maximum questions"
            type="number"
            min={3}
            max={30}
            description="Main questions, not counting follow-ups."
          />
          <SelectField
            control={form.control}
            name="settings.language"
            label="Interview language"
            options={INTERVIEW_LANGUAGES.map((l) => ({ value: l, label: LANGUAGE_LABELS[l] ?? l }))}
          />
          <SelectField
            control={form.control}
            name="settings.difficulty"
            label="Difficulty"
            options={toOptions(DIFFICULTY_LABELS, INTERVIEW_DIFFICULTIES)}
          />
        </div>
        <CheckboxField
          control={form.control}
          name="settings.allowFollowUps"
          label="Allow follow-up questions"
          description="The AI may ask a short follow-up when an answer is vague or incomplete."
        />
        <StepActions pending={update.isPending} onBack={onBack} submitLabel="Save & finish" />
      </form>
    </Form>
  );
}
