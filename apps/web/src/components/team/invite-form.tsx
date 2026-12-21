'use client';

import {
  createInviteRequestSchema,
  ERROR_CODES,
  USER_ROLES,
  type CreateInviteRequest,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { FormAlert } from '@/components/form/form-alert';
import { SelectField } from '@/components/form/select-field';
import { TextField } from '@/components/form/text-field';
import { ROLE_LABELS } from '@/components/recruiter/user-menu';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { applyFormError, isApiError } from '@/lib/api';
import { useCreateInvite } from '@/lib/hooks/use-team';

export const ROLE_OPTIONS = USER_ROLES.map((role) => ({ value: role, label: ROLE_LABELS[role] }));

export function InviteForm() {
  const form = useForm<CreateInviteRequest>({
    resolver: zodResolver(createInviteRequestSchema),
    defaultValues: { email: '', role: 'RECRUITER' },
  });
  const invite = useCreateInvite();

  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={form.handleSubmit((values) =>
          invite.mutate(values, {
            onSuccess: (created) => {
              toast.success(`Invitation sent to ${created.email}`);
              form.reset({ email: '', role: values.role });
            },
            onError: (error) => {
              if (isApiError(error) && error.code === ERROR_CODES.CONFLICT) {
                form.setError('email', { type: 'server', message: error.message });
              } else {
                applyFormError(error, form.setError);
              }
            },
          }),
        )}
        className="grid gap-4 sm:grid-cols-[1fr_10rem_auto] sm:items-start"
      >
        <FormAlert className="sm:col-span-3">{form.formState.errors.root?.message}</FormAlert>
        <TextField
          control={form.control}
          name="email"
          label="Email"
          type="email"
          placeholder="teammate@example.com"
        />
        <SelectField control={form.control} name="role" label="Role" options={ROLE_OPTIONS} />
        <Button type="submit" className="sm:mt-[1.375rem]" disabled={invite.isPending}>
          {invite.isPending ? 'Sending…' : 'Send invite'}
        </Button>
      </form>
    </Form>
  );
}
