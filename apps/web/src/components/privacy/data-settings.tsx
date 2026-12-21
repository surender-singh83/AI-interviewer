'use client';

import {
  RETENTION_DAYS_MAX,
  RETENTION_DAYS_MIN,
  updateOrgDataSettingsRequestSchema,
  type UpdateOrgDataSettingsRequest,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

import { FormAlert } from '@/components/form/form-alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { applyFormError } from '@/lib/api';
import { useOrgDataSettings, useUpdateOrgDataSettings } from '@/lib/hooks/use-privacy';

import { AdminOnly } from './admin-only';

type Output = z.output<typeof updateOrgDataSettingsRequestSchema>;

/** F12-S8 / S11 — retention period and how candidate data requests are handled. */
export function DataSettings() {
  return (
    <AdminOnly what="data settings">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Data &amp; privacy</h1>
          <p className="text-sm text-muted-foreground">
            How long candidate data is kept, and how to answer a candidate who asks about their
            data.
          </p>
        </div>
        <RetentionCard />
        <DataRequestsCard />
      </div>
    </AdminOnly>
  );
}

function RetentionCard() {
  const settings = useOrgDataSettings();
  const update = useUpdateOrgDataSettings();
  const form = useForm<UpdateOrgDataSettingsRequest, unknown, Output>({
    resolver: zodResolver(updateOrgDataSettingsRequestSchema),
    defaultValues: { retentionDays: 365 },
  });
  const loaded = settings.data?.retentionDays;
  useEffect(() => {
    if (loaded !== undefined) form.reset({ retentionDays: loaded });
  }, [loaded, form]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Retention period</CardTitle>
        <CardDescription>
          Every night, candidates with no activity for longer than this are erased automatically:
          their details, resume, interviews, scores, notes and decisions. The audit log keeps a
          record that the erasure happened, without personal data.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {settings.isPending ? (
          <Skeleton className="h-20 w-full max-w-sm" />
        ) : (
          <Form {...form}>
            <form
              noValidate
              className="flex max-w-md flex-col gap-4 sm:flex-row sm:items-start"
              onSubmit={form.handleSubmit((values) =>
                update.mutate(values, {
                  onSuccess: (saved) => {
                    toast.success(`Candidate data is now kept for ${saved.retentionDays} days`);
                    form.reset({ retentionDays: saved.retentionDays });
                  },
                  onError: (err) => applyFormError(err, form.setError),
                }),
              )}
            >
              <FormAlert>{form.formState.errors.root?.message}</FormAlert>
              <FormField
                control={form.control}
                name="retentionDays"
                render={({ field }) => (
                  <FormItem className="flex-1">
                    <FormLabel>Keep candidate data for (days)</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={RETENTION_DAYS_MIN}
                        max={RETENTION_DAYS_MAX}
                        {...field}
                        value={
                          field.value === undefined || field.value === null
                            ? ''
                            : String(field.value)
                        }
                      />
                    </FormControl>
                    <FormDescription>
                      Between {RETENTION_DAYS_MIN} and {RETENTION_DAYS_MAX} days, counted from the
                      candidate&apos;s last activity.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <Button
                type="submit"
                className="sm:mt-6"
                disabled={update.isPending || !form.formState.isDirty}
              >
                {update.isPending ? 'Saving…' : 'Save'}
              </Button>
            </form>
          </Form>
        )}
      </CardContent>
    </Card>
  );
}

function DataRequestsCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>When a candidate asks about their data</CardTitle>
        <CardDescription>
          Candidates are told they can ask you for their data or for its deletion (see the{' '}
          <a href="/candidate-privacy" className="underline" target="_blank" rel="noreferrer">
            candidate privacy notice
          </a>
          ). Recruiters and admins handle requests from the candidate&apos;s page.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            <strong>Confirm who is asking.</strong> Reply only to the email address you hold for the
            candidate.
          </li>
          <li>
            <strong>Access request:</strong> open the candidate in <em>Candidates</em> and choose{' '}
            <em>Export data</em>. Send the file through a secure channel.
          </li>
          <li>
            <strong>Deletion request:</strong> choose <em>Erase candidate</em>. Everything about
            them is deleted at once, across all jobs.
          </li>
          <li>
            <strong>Questions about a decision or a human alternative:</strong> a person on the
            hiring team reviews every AI score and makes every decision. Offer a call with a
            recruiter if the candidate prefers not to be interviewed by the AI.
          </li>
          <li>Each export and erasure is recorded in the audit log.</li>
        </ol>
      </CardContent>
    </Card>
  );
}
