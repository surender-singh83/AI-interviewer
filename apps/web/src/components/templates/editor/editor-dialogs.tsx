'use client';

import type { JobSkill } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { SparklesIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm, type ErrorOption } from 'react-hook-form';
import type { z } from 'zod';

import { FormAlert } from '@/components/form/form-alert';
import { SelectField } from '@/components/form/select-field';
import { TextField } from '@/components/form/text-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type {
  NewSectionFields,
  QuestionFields as QuestionFieldValues,
  SectionFields,
} from '@/lib/templates/edit';
import { editErrorMessage } from '@/lib/templates/errors';
import {
  EMPTY_QUESTION,
  newSectionFormSchema,
  questionFormSchema,
  sectionFormSchema,
  type NewSectionFormValues,
  type QuestionFormValues,
  type SectionFormValues,
} from '@/lib/templates/forms';

import { QuestionFields } from './question-fields';

// F08-S9 editor dialogs. Each is mounted only while open; `onSubmit` saves the whole plan and
// throws on failure, which is shown inside the dialog so nothing typed is lost.

type Close = () => void;

/** Runs a save; on failure shows the reason as the form-level error and keeps the dialog open. */
export async function submitting(
  setError: (name: 'root', error: ErrorOption) => void,
  save: () => Promise<void>,
) {
  try {
    await save();
  } catch (err) {
    setError('root', { type: 'server', message: editErrorMessage(err) });
  }
}

export function FormDialog({
  title,
  description,
  onClose,
  wide,
  children,
}: {
  title: string;
  description?: ReactNode;
  onClose: Close;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={wide ? 'max-h-[90vh] overflow-y-auto sm:max-w-2xl' : undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function SaveButton({
  pending,
  label = 'Save',
  pendingLabel = 'Saving…',
}: {
  pending: boolean;
  label?: string;
  pendingLabel?: string;
}) {
  return (
    <Button type="submit" disabled={pending}>
      {pending ? pendingLabel : label}
    </Button>
  );
}

const REVIEW_NOTE =
  'Changed wording is checked again for questions about protected characteristics.';

/** Add a question to a section, or edit one. */
export function QuestionDialog({
  title,
  initial = EMPTY_QUESTION,
  allowFollowUps,
  onSubmit,
  onClose,
}: {
  title: string;
  initial?: QuestionFormValues;
  allowFollowUps: boolean;
  onSubmit: (fields: QuestionFieldValues) => Promise<void>;
  onClose: Close;
}) {
  const form = useForm<QuestionFormValues, unknown, z.output<typeof questionFormSchema>>({
    resolver: zodResolver(questionFormSchema),
    defaultValues: initial,
  });
  return (
    <FormDialog title={title} description={REVIEW_NOTE} onClose={onClose} wide>
      <Form {...form}>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((values) =>
            submitting(form.setError, () => onSubmit(values)),
          )}
        >
          <FormAlert>{form.formState.errors.root?.message}</FormAlert>
          <QuestionFields control={form.control} allowFollowUps={allowFollowUps} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SaveButton pending={form.formState.isSubmitting} pendingLabel="Saving and checking…" />
          </DialogFooter>
        </form>
      </Form>
    </FormDialog>
  );
}

/** Rename a section or change its time budget. */
export function SectionDialog({
  initial,
  onSubmit,
  onClose,
}: {
  initial: SectionFields;
  onSubmit: (fields: SectionFields) => Promise<void>;
  onClose: Close;
}) {
  const form = useForm<SectionFormValues, unknown, z.output<typeof sectionFormSchema>>({
    resolver: zodResolver(sectionFormSchema),
    defaultValues: { title: initial.title, timeBudgetMinutes: String(initial.timeBudgetMinutes) },
  });
  return (
    <FormDialog title="Edit section" onClose={onClose}>
      <Form {...form}>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((values) =>
            submitting(form.setError, () => onSubmit(values)),
          )}
        >
          <FormAlert>{form.formState.errors.root?.message}</FormAlert>
          <TextField control={form.control} name="title" label="Title" />
          <div className="sm:w-40">
            <TextField
              control={form.control}
              name="timeBudgetMinutes"
              label="Minutes"
              type="number"
              inputMode="numeric"
              min={1}
              max={120}
            />
          </div>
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

/** A new section with its first question (a section always needs one). */
export function NewSectionDialog({
  skills,
  allowFollowUps,
  onSubmit,
  onClose,
}: {
  skills: JobSkill[];
  allowFollowUps: boolean;
  onSubmit: (fields: NewSectionFields) => Promise<void>;
  onClose: Close;
}) {
  const form = useForm<NewSectionFormValues, unknown, z.output<typeof newSectionFormSchema>>({
    resolver: zodResolver(newSectionFormSchema),
    defaultValues: { title: '', timeBudgetMinutes: '5', skillId: '', question: EMPTY_QUESTION },
  });
  const skillOptions = [
    { value: '', label: 'General (no skill)' },
    ...skills.map((s) => ({ value: s.id, label: s.mustHave ? `${s.name} (must-have)` : s.name })),
  ];
  return (
    <FormDialog
      title="Add section"
      description={`A section assesses one skill (or none, e.g. a warm-up). ${REVIEW_NOTE}`}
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
          <div className="grid gap-4 sm:grid-cols-[1fr_12rem_7rem]">
            <TextField control={form.control} name="title" label="Title" />
            <SelectField
              control={form.control}
              name="skillId"
              label="Skill"
              options={skillOptions}
            />
            <TextField
              control={form.control}
              name="timeBudgetMinutes"
              label="Minutes"
              type="number"
              inputMode="numeric"
              min={1}
              max={120}
            />
          </div>
          <p className="text-sm font-medium">First question</p>
          <QuestionFields
            control={form.control}
            prefix="question."
            allowFollowUps={allowFollowUps}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SaveButton
              pending={form.formState.isSubmitting}
              label="Add section"
              pendingLabel="Adding and checking…"
            />
          </DialogFooter>
        </form>
      </Form>
    </FormDialog>
  );
}

/** Ask the AI for a different version of one question, optionally steered by the recruiter. */
export function RegenerateDialog({
  questionText,
  onSubmit,
  onClose,
}: {
  questionText: string;
  onSubmit: (instruction: string | undefined) => Promise<void>;
  onClose: Close;
}) {
  const [instruction, setInstruction] = useState('');
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const tooLong = instruction.length > 300;

  async function run() {
    setPending(true);
    setError(undefined);
    try {
      await onSubmit(instruction.trim() || undefined);
    } catch (err) {
      setError(editErrorMessage(err));
      setPending(false);
    }
  }

  return (
    <FormDialog
      title="Regenerate question"
      description="The AI writes a different question with the same purpose. The current one is replaced."
      onClose={onClose}
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!tooLong) void run();
        }}
      >
        <FormAlert>{error}</FormAlert>
        <blockquote className="border-l-2 pl-3 text-sm text-muted-foreground">
          {questionText}
        </blockquote>
        <div className="grid gap-2">
          <Label htmlFor="regenerate-instruction">What should change? (optional)</Label>
          <Textarea
            id="regenerate-instruction"
            rows={3}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="e.g. focus on query performance, make it harder"
            aria-invalid={tooLong || undefined}
          />
          <p className={tooLong ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
            {instruction.length} / 300 characters
          </p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending || tooLong}>
            <SparklesIcon />
            {pending ? 'Regenerating…' : 'Regenerate'}
          </Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

/** Yes/no confirmation for removals. */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  onClose: Close;
}) {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  return (
    <FormDialog title={title} description={description} onClose={onClose}>
      <FormAlert>{error}</FormAlert>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={pending}
          onClick={async () => {
            setPending(true);
            setError(undefined);
            try {
              await onConfirm();
            } catch (err) {
              setError(editErrorMessage(err));
              setPending(false);
            }
          }}
        >
          {pending ? 'Removing…' : confirmLabel}
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}
