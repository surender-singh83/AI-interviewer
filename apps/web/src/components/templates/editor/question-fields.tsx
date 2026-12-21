'use client';

import {
  INTERVIEW_DIFFICULTIES,
  TEMPLATE_MAX_FOLLOW_UP_HINTS,
  TEMPLATE_MAX_SIGNALS,
} from '@aiinterviewer/shared';
import type { Control, FieldValues, Path } from 'react-hook-form';

import { SelectField } from '@/components/form/select-field';
import { TextareaField } from '@/components/form/textarea-field';
import { DIFFICULTY_LABELS, toOptions } from '@/lib/jobs/labels';

const DIFFICULTY_OPTIONS = toOptions(DIFFICULTY_LABELS, INTERVIEW_DIFFICULTIES);

/**
 * The fields of one question (F08-S9), for any form whose values hold a `QuestionFormValues`
 * at `prefix` (e.g. `''` for the question dialog, `'question.'` for a new section).
 */
export function QuestionFields<T extends FieldValues>({
  control,
  prefix = '',
  allowFollowUps,
}: {
  control: Control<T>;
  prefix?: '' | 'question.';
  allowFollowUps: boolean;
}) {
  const name = (field: string) => `${prefix}${field}` as Path<T>;
  return (
    <>
      <TextareaField
        control={control}
        name={name('text')}
        label="Question"
        rows={3}
        description="What the AI interviewer asks the candidate."
      />
      <TextareaField
        control={control}
        name={name('intent')}
        label="Intent"
        rows={2}
        description="What this question should find out. Not shown to the candidate."
      />
      <div className="sm:w-48">
        <SelectField
          control={control}
          name={name('difficulty')}
          label="Difficulty"
          options={DIFFICULTY_OPTIONS}
        />
      </div>
      <TextareaField
        control={control}
        name={name('expectedSignals')}
        label="Strong answers include"
        rows={3}
        description={`One per line, up to ${TEMPLATE_MAX_SIGNALS}. Used to score the answer.`}
      />
      <TextareaField
        control={control}
        name={name('followUpHints')}
        label="Follow-up directions (optional)"
        rows={2}
        description={
          allowFollowUps
            ? `One per line, up to ${TEMPLATE_MAX_FOLLOW_UP_HINTS}. Where the AI may probe deeper.`
            : 'Follow-ups are turned off in this job’s settings, so leave this empty.'
        }
      />
    </>
  );
}
