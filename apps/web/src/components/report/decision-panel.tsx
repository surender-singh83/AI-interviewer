'use client';

import {
  DECISION_NOTE_MAX,
  recordDecisionRequestSchema,
  type ApplicationDecision,
  type ApplicationStatus,
  type HiringDecision,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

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
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { applyFormError } from '@/lib/api';
import { useRecordDecision } from '@/lib/hooks/use-reports';
import { allowedDecisions } from '@/lib/reports/decisions';
import { DECISION_ACTION_LABELS, DECISION_LABELS } from '@/lib/reports/labels';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const DESCRIPTIONS: Record<HiringDecision, string> = {
  ADVANCE: 'The candidate moves to the next stage.',
  REJECT: 'The candidate is rejected for this job. No email is sent.',
  HOLD: 'Record that you reviewed the candidate without moving them yet.',
};

type Values = z.input<typeof recordDecisionRequestSchema>;

/** F11 — the human decision: Advance / Reject / Hold, with an optional note. */
export function DecisionPanel({
  applicationId,
  candidateName,
  status,
  decisions,
  canDecide,
}: {
  applicationId: string;
  candidateName: string;
  status: ApplicationStatus;
  decisions: ApplicationDecision[];
  canDecide: boolean;
}) {
  const [pending, setPending] = useState<HiringDecision | null>(null);
  const record = useRecordDecision(applicationId);
  const form = useForm<Values, unknown, z.output<typeof recordDecisionRequestSchema>>({
    resolver: zodResolver(recordDecisionRequestSchema),
    defaultValues: { decision: 'HOLD', note: '' },
  });
  const options = canDecide ? allowedDecisions(status) : [];
  const latest = decisions[0];

  function start(decision: HiringDecision) {
    form.reset({ decision, note: '' });
    setPending(decision);
  }

  async function onSubmit(values: z.output<typeof recordDecisionRequestSchema>) {
    try {
      await record.mutateAsync({ decision: values.decision, note: values.note ?? undefined });
    } catch (err) {
      applyFormError(err, form.setError);
      return;
    }
    toast.success(`${candidateName}: ${DECISION_LABELS[values.decision].toLowerCase()}.`);
    setPending(null);
  }

  return (
    <div className="space-y-2">
      {latest && (
        <p className="text-sm">
          <span className="font-medium">{DECISION_LABELS[latest.decision]}</span>
          <span className="text-muted-foreground">
            {' '}
            by {latest.decidedBy.name}, {timeFormat.format(new Date(latest.createdAt))}
          </span>
          {latest.note && <span className="block text-muted-foreground">“{latest.note}”</span>}
        </p>
      )}
      {options.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {options.map((d) => (
            <Button
              key={d}
              size="sm"
              variant={d === 'ADVANCE' ? 'default' : d === 'REJECT' ? 'destructive' : 'outline'}
              onClick={() => start(d)}
            >
              {DECISION_ACTION_LABELS[d]}
            </Button>
          ))}
        </div>
      )}
      <Dialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent>
          {pending && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {DECISION_ACTION_LABELS[pending]} {candidateName}?
                </DialogTitle>
                <DialogDescription>{DESCRIPTIONS[pending]}</DialogDescription>
              </DialogHeader>
              <Form {...form}>
                <form noValidate className="grid gap-4" onSubmit={form.handleSubmit(onSubmit)}>
                  <FormAlert>{form.formState.errors.root?.message}</FormAlert>
                  <TextareaField
                    control={form.control}
                    name="note"
                    label="Note (optional)"
                    description="Visible to your team and included in the PDF."
                    rows={3}
                    maxLength={DECISION_NOTE_MAX}
                  />
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setPending(null)}>
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant={pending === 'REJECT' ? 'destructive' : 'default'}
                      disabled={record.isPending}
                    >
                      {record.isPending
                        ? 'Saving…'
                        : `Confirm: ${DECISION_ACTION_LABELS[pending].toLowerCase()}`}
                    </Button>
                  </DialogFooter>
                </form>
              </Form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
