'use client';

import { resetPasswordRequestSchema } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { FormAlert } from '@/components/form/form-alert';
import { TextField } from '@/components/form/text-field';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { applyFormError, resetPassword } from '@/lib/api';

// Shared rules for the password; "confirm" is a UI-only check layered on top.
const formSchema = resetPasswordRequestSchema
  .pick({ password: true })
  .extend({ confirm: z.string() })
  .refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    error: 'Passwords do not match',
  });
type FormValues = z.infer<typeof formSchema>;

export function ResetPasswordForm({ token }: { token: string }) {
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { password: '', confirm: '' },
  });

  const mutation = useMutation({
    mutationFn: (values: FormValues) => resetPassword({ token, password: values.password }),
    onError: (error) => applyFormError(error, form.setError),
  });

  if (mutation.isSuccess) {
    return (
      <div className="grid gap-4">
        <FormAlert variant="success">
          Your password has been changed and you have been signed out on all devices.
        </FormAlert>
        <Button asChild>
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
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
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          description="At least 10 characters."
          autoFocus
        />
        <TextField
          control={form.control}
          name="confirm"
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
        />
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? 'Saving…' : 'Set new password'}
        </Button>
      </form>
    </Form>
  );
}
