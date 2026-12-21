'use client';

import { acceptInviteRequestSchema } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';

import { FormAlert } from '@/components/form/form-alert';
import { TextField } from '@/components/form/text-field';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { acceptInvite, applyFormError } from '@/lib/api';
import { DEFAULT_AFTER_LOGIN } from '@/lib/auth/redirects';
import { useSetSession } from '@/lib/hooks/use-auth';

const formSchema = acceptInviteRequestSchema.omit({ token: true });
type FormValues = z.infer<typeof formSchema>;

export function AcceptInviteForm({ token }: { token: string }) {
  const router = useRouter();
  const setSession = useSetSession();
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: '', password: '' },
  });

  const mutation = useMutation({
    mutationFn: (values: FormValues) => acceptInvite({ ...values, token }),
    onSuccess: (session) => {
      setSession(session);
      router.replace(DEFAULT_AFTER_LOGIN);
      router.refresh();
    },
    onError: (error) => applyFormError(error, form.setError),
  });

  return (
    <Form {...form}>
      <form
        // F12-S14: if the form is submitted before JavaScript loads, never put credentials in the URL.
        method="post"
        noValidate
        onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
        className="grid gap-4"
      >
        <FormAlert>{form.formState.errors.root?.message}</FormAlert>
        <TextField
          control={form.control}
          name="name"
          label="Your name"
          autoComplete="name"
          autoFocus
        />
        <TextField
          control={form.control}
          name="password"
          label="Choose a password"
          type="password"
          autoComplete="new-password"
          description="At least 10 characters."
        />
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? 'Joining…' : 'Join the team'}
        </Button>
      </form>
    </Form>
  );
}
