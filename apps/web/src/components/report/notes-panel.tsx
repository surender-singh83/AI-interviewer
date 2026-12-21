'use client';

import {
  createReviewNoteRequestSchema,
  REVIEW_NOTE_MAX,
  type CreateReviewNoteRequest,
  type ReviewNote,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';

import { FormAlert } from '@/components/form/form-alert';
import { TextareaField } from '@/components/form/textarea-field';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { applyFormError } from '@/lib/api';
import { useAddReviewNote } from '@/lib/hooks/use-reports';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Review notes, oldest first; recruiters and admins can add one. */
export function NotesPanel({
  applicationId,
  notes,
  canAdd,
}: {
  applicationId: string;
  notes: ReviewNote[];
  canAdd: boolean;
}) {
  const add = useAddReviewNote(applicationId);
  const form = useForm<CreateReviewNoteRequest>({
    resolver: zodResolver(createReviewNoteRequestSchema),
    defaultValues: { body: '' },
  });

  async function onSubmit(values: CreateReviewNoteRequest) {
    try {
      await add.mutateAsync(values);
    } catch (err) {
      applyFormError(err, form.setError);
      return;
    }
    form.reset({ body: '' });
  }

  return (
    <div className="space-y-4">
      {notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No notes yet.</p>
      ) : (
        <ul className="space-y-3">
          {notes.map((n) => (
            <li key={n.id} className="text-sm">
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{n.author.name}</span> ·{' '}
                {timeFormat.format(new Date(n.createdAt))}
              </p>
              <p className="whitespace-pre-wrap">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <Form {...form}>
          <form noValidate className="grid gap-2" onSubmit={form.handleSubmit(onSubmit)}>
            <FormAlert>{form.formState.errors.root?.message}</FormAlert>
            <TextareaField
              control={form.control}
              name="body"
              label="Add a note"
              rows={3}
              maxLength={REVIEW_NOTE_MAX}
            />
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={add.isPending}>
                {add.isPending ? 'Adding…' : 'Add note'}
              </Button>
            </div>
          </form>
        </Form>
      )}
    </div>
  );
}
