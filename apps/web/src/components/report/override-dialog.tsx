'use client';

import {
  OVERRIDE_REASON_MAX,
  overrideSkillScoreRequestSchema,
  type OverrideSkillScoreRequest,
  type SkillScore,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { FormAlert } from '@/components/form/form-alert';
import { TextareaField } from '@/components/form/textarea-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { applyFormError } from '@/lib/api';
import { useOverrideSkillScore } from '@/lib/hooks/use-reports';
import { cn } from '@/lib/utils';

/** F11-S9 — change a skill score with a reason (F10 override API: audited, overall recomputed). */
export function OverrideDialog({ skill }: { skill: SkillScore }) {
  const [open, setOpen] = useState(false);
  const override = useOverrideSkillScore();
  const defaults = { score: skill.score ?? 3, reason: '' };
  const form = useForm<OverrideSkillScoreRequest>({
    resolver: zodResolver(overrideSkillScoreRequestSchema),
    defaultValues: defaults,
  });

  async function onSubmit(values: OverrideSkillScoreRequest) {
    if (values.score === skill.score) {
      form.setError('score', { message: 'Pick a different score' });
      return;
    }
    try {
      await override.mutateAsync({ id: skill.id, ...values });
    } catch (err) {
      applyFormError(err, form.setError);
      return;
    }
    toast.success(`${skill.skillName}: score changed to ${values.score}.`);
    form.reset(defaults);
    setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) form.reset(defaults);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Change score
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change the {skill.skillName} score</DialogTitle>
          <DialogDescription>
            The AI’s score ({skill.aiScore ?? 'insufficient data'}) is kept next to yours. Your
            name, the time and your reason are recorded, and the overall score is recalculated.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form noValidate className="grid gap-4" onSubmit={form.handleSubmit(onSubmit)}>
            <FormAlert>{form.formState.errors.root?.message}</FormAlert>
            <FormField
              control={form.control}
              name="score"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>New score</FormLabel>
                  <FormControl>
                    <div role="radiogroup" aria-label="New score" className="flex gap-2">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          role="radio"
                          aria-checked={field.value === n}
                          onClick={() => field.onChange(n)}
                          className={cn(
                            'size-10 rounded-md border text-sm font-semibold transition-colors hover:bg-accent',
                            field.value === n &&
                              'border-primary bg-primary text-primary-foreground hover:bg-primary',
                          )}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <TextareaField
              control={form.control}
              name="reason"
              label="Reason"
              description="What in the transcript supports the new score?"
              rows={4}
              maxLength={OVERRIDE_REASON_MAX}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={override.isPending}>
                {override.isPending ? 'Saving…' : 'Save score'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
