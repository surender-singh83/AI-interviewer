'use client';

import { ERROR_CODES, signupRequestSchema, type SignupRequest } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { FormAlert } from '@/components/form/form-alert';
import { TextField } from '@/components/form/text-field';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { applyFormError, isApiError, signup } from '@/lib/api';
import { DEFAULT_AFTER_LOGIN } from '@/lib/auth/redirects';
import { useSetSession } from '@/lib/hooks/use-auth';

export function SignupForm() {
  const router = useRouter();
  const setSession = useSetSession();
  const form = useForm<SignupRequest>({
    resolver: zodResolver(signupRequestSchema),
    defaultValues: { orgName: '', name: '', email: '', password: '' },
  });

  const mutation = useMutation({
    mutationFn: signup,
    onSuccess: (session) => {
      setSession(session);
      router.replace(DEFAULT_AFTER_LOGIN);
      router.refresh();
    },
    onError: (error) => {
      if (isApiError(error) && error.code === ERROR_CODES.CONFLICT) {
        form.setError('email', { type: 'server', message: error.message });
        return;
      }
      applyFormError(error, form.setError);
    },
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
          name="orgName"
          label="Company name"
          autoComplete="organization"
          autoFocus
        />
        <TextField control={form.control} name="name" label="Your name" autoComplete="name" />
        <TextField
          control={form.control}
          name="email"
          label="Work email"
          type="email"
          autoComplete="email"
        />
        <TextField
          control={form.control}
          name="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          description="At least 10 characters."
        />
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? 'Creating your account…' : 'Create account'}
        </Button>
      </form>
    </Form>
  );
}
