'use client';

import { forgotPasswordRequestSchema, type ForgotPasswordRequest } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';

import { FormAlert } from '@/components/form/form-alert';
import { TextField } from '@/components/form/text-field';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { applyFormError, forgotPassword } from '@/lib/api';

export function ForgotPasswordForm() {
  const form = useForm<ForgotPasswordRequest>({
    resolver: zodResolver(forgotPasswordRequestSchema),
    defaultValues: { email: '' },
  });

  const mutation = useMutation({
    mutationFn: forgotPassword,
    onError: (error) => applyFormError(error, form.setError),
  });

  if (mutation.isSuccess) {
    // Same message whether or not the email exists (the API does not tell us either).
    return (
      <FormAlert variant="success">
        If an account exists for <strong>{mutation.variables.email}</strong>, we sent a link to
        reset the password. It expires in 60 minutes.
      </FormAlert>
    );
  }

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
          name="email"
          label="Work email"
          type="email"
          autoComplete="email"
          autoFocus
        />
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? 'Sending…' : 'Send reset link'}
        </Button>
      </form>
    </Form>
  );
}
