'use client';

import type { JobSkill } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type Control, type FieldValues, type Path } from 'react-hook-form';
import type { z } from 'zod';

import { FormAlert } from '@/components/form/form-alert';
import { SelectField } from '@/components/form/select-field';
import { TextareaField } from '@/components/form/textarea-field';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { SKILL_WEIGHT_LABELS } from '@/lib/jobs/labels';
import type { CriterionFields as CriterionFieldValues } from '@/lib/templates/edit';
import {
  criterionFormSchema,
  newCriterionFormSchema,
  type CriterionFormValues,
  type NewCriterionFormValues,
} from '@/lib/templates/forms';

import { FormDialog, SaveButton, submitting } from './editor-dialogs';

// F08-S10 rubric dialogs: what a weak (1), adequate (3) and strong (5) answer looks like per skill.

const WEIGHT_OPTIONS = [1, 2, 3, 4, 5].map((w) => ({
  value: String(w),
  label: `${w} · ${SKILL_WEIGHT_LABELS[w] ?? ''}`,
}));

function CriterionFields<T extends FieldValues>({ control }: { control: Control<T> }) {
  const name = (field: string) => field as Path<T>;
  return (
    <>
      <TextareaField
        control={control}
        name={name('description')}
        label="What is assessed"
        rows={2}
      />
      <div className="sm:w-56">
        <SelectField
          control={control}
          name={name('weight')}
          label="Weight"
          options={WEIGHT_OPTIONS}
          description="How much this skill counts in the overall score."
        />
      </div>
      <TextareaField control={control} name={name('level1')} label="1 · Weak answer" rows={2} />
      <TextareaField control={control} name={name('level3')} label="3 · Adequate answer" rows={2} />
      <TextareaField control={control} name={name('level5')} label="5 · Strong answer" rows={2} />
    </>
  );
}

export function CriterionDialog({
  skillName,
  initial,
  onSubmit,
  onClose,
}: {
  skillName: string;
  initial: CriterionFormValues;
  onSubmit: (fields: CriterionFieldValues) => Promise<void>;
  onClose: () => void;
}) {
  const form = useForm<CriterionFormValues, unknown, z.output<typeof criterionFormSchema>>({
    resolver: zodResolver(criterionFormSchema),
    defaultValues: initial,
  });
  return (
    <FormDialog
      title={`Rubric: ${skillName}`}
      description="Scores are computed from these levels and weights in code, never by the AI."
      onClose={onClose}
      wide
    >
      <Form {...form}>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((values) =>
            submitting(form.setError, () => onSubmit(values)),
          )}
        >
          <FormAlert>{form.formState.errors.root?.message}</FormAlert>
          <CriterionFields control={form.control} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SaveButton pending={form.formState.isSubmitting} />
          </DialogFooter>
        </form>
      </Form>
    </FormDialog>
  );
}

/** A criterion for a job skill the rubric does not score yet. */
export function NewCriterionDialog({
  skills,
  onSubmit,
  onClose,
}: {
  skills: JobSkill[];
  onSubmit: (skillId: string, fields: CriterionFieldValues) => Promise<void>;
  onClose: () => void;
}) {
  const first = skills[0];
  const form = useForm<NewCriterionFormValues, unknown, z.output<typeof newCriterionFormSchema>>({
    resolver: zodResolver(newCriterionFormSchema),
    defaultValues: {
      skillId: first?.id ?? '',
      description: '',
      level1: '',
      level3: '',
      level5: '',
      weight: String(first?.weight ?? 3),
    },
  });
  return (
    <FormDialog
      title="Add rubric criterion"
      description="Every skill with questions needs a criterion before the plan can be approved."
      onClose={onClose}
      wide
    >
      <Form {...form}>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit(({ skillId, ...fields }) =>
            submitting(form.setError, () => onSubmit(skillId, fields)),
          )}
        >
          <FormAlert>{form.formState.errors.root?.message}</FormAlert>
          <SelectField
            control={form.control}
            name="skillId"
            label="Skill"
            options={skills.map((s) => ({ value: s.id, label: s.name }))}
          />
          <CriterionFields control={form.control} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SaveButton pending={form.formState.isSubmitting} label="Add criterion" />
          </DialogFooter>
        </form>
      </Form>
    </FormDialog>
  );
}
