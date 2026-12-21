'use client';

import {
  JOB_MAX_SKILLS,
  replaceJobSkillsRequestSchema,
  SKILL_CATEGORIES,
  type Job,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

import { CheckboxField } from '@/components/form/checkbox-field';
import { FormAlert } from '@/components/form/form-alert';
import { SelectField } from '@/components/form/select-field';
import { TextField } from '@/components/form/text-field';
import { EmptyState } from '@/components/states/empty-state';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { applyFormError } from '@/lib/api';
import { useReplaceJobSkills } from '@/lib/hooks/use-jobs';
import { SKILL_CATEGORY_LABELS, SKILL_WEIGHT_LABELS, toOptions } from '@/lib/jobs/labels';

import { SkillSuggestions } from './skill-suggestions';
import { StepActions } from './step-actions';

type Values = z.input<typeof replaceJobSkillsRequestSchema>;

const WEIGHT_OPTIONS = [1, 2, 3, 4, 5].map((w) => ({
  value: String(w),
  label: SKILL_WEIGHT_LABELS[w] ?? String(w),
}));
const CATEGORY_OPTIONS = toOptions(SKILL_CATEGORY_LABELS, SKILL_CATEGORIES);

/** Step 3: the skills the interview should probe, with weights (saved as one list). */
export function SkillsStep({
  job,
  onSaved,
  onBack,
}: {
  job: Job;
  onSaved: (job: Job) => void;
  onBack: () => void;
}) {
  const replace = useReplaceJobSkills(job.id);
  const form = useForm<Values, unknown, z.output<typeof replaceJobSkillsRequestSchema>>({
    resolver: zodResolver(replaceJobSkillsRequestSchema),
    defaultValues: {
      skills: job.skills.map(({ name, category, weight, mustHave }) => ({
        name,
        category,
        weight: String(weight),
        mustHave,
      })),
    },
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'skills' });
  const current = useWatch({ control: form.control, name: 'skills' }) ?? [];
  const existingNames = new Set(current.map((s) => (s.name ?? '').trim().toLowerCase()));
  const addSkill = () =>
    append(
      { name: '', category: 'TECHNICAL', weight: '3', mustHave: false },
      { shouldFocus: true },
    );

  return (
    <Form {...form}>
      <form
        noValidate
        className="grid gap-5"
        onSubmit={form.handleSubmit((values) =>
          replace.mutate(values, {
            onSuccess: onSaved,
            onError: (err) => applyFormError(err, form.setError),
          }),
        )}
      >
        <FormAlert>
          {form.formState.errors.root?.message ?? form.formState.errors.skills?.message}
        </FormAlert>
        <SkillSuggestions
          jobId={job.id}
          hasDescription={job.descriptionText.trim() !== ''}
          existingNames={existingNames}
          room={JOB_MAX_SKILLS - fields.length}
          onAdd={(skills) => {
            append(
              skills.map(({ name, category, weight, mustHave }) => ({
                name,
                category,
                weight: String(weight),
                mustHave,
              })),
            );
            toast.success(
              `Added ${skills.length} suggested skill${skills.length === 1 ? '' : 's'}. Review and save.`,
            );
          }}
        />
        <p className="text-sm text-muted-foreground">
          Weight tells the AI how much time and score each skill deserves. Mark must-haves so a weak
          answer there is flagged clearly. An open job needs at least one skill.
        </p>

        {fields.length === 0 ? (
          <EmptyState
            title="No skills yet"
            description="Add the skills this interview should assess."
            action={
              <Button type="button" onClick={addSkill}>
                <PlusIcon />
                Add skill
              </Button>
            }
            className="py-8"
          />
        ) : (
          <ul className="grid gap-3">
            {fields.map((field, index) => (
              <li
                key={field.id}
                className="grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_9rem_11rem_auto] sm:items-start"
              >
                <TextField
                  control={form.control}
                  name={`skills.${index}.name`}
                  label="Skill"
                  placeholder="e.g. PostgreSQL"
                />
                <SelectField
                  control={form.control}
                  name={`skills.${index}.category`}
                  label="Category"
                  options={CATEGORY_OPTIONS}
                />
                <SelectField
                  control={form.control}
                  name={`skills.${index}.weight`}
                  label="Weight"
                  options={WEIGHT_OPTIONS}
                />
                <div className="flex items-center justify-between gap-3 sm:mt-[1.6rem] sm:flex-col sm:items-end">
                  <CheckboxField
                    control={form.control}
                    name={`skills.${index}.mustHave`}
                    label="Must-have"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove skill ${index + 1}`}
                    onClick={() => remove(index)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {fields.length > 0 && fields.length < JOB_MAX_SKILLS && (
          <Button type="button" variant="outline" className="w-fit" onClick={addSkill}>
            <PlusIcon />
            Add skill
          </Button>
        )}
        <StepActions pending={replace.isPending} onBack={onBack} />
      </form>
    </Form>
  );
}
