'use client';

import { loginRequestSchema, type LoginRequest } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { FormAlert } from '@/components/form/form-alert';
import { TextField } from '@/components/form/text-field';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { applyFormError, login } from '@/lib/api';
import { safeNextPath } from '@/lib/auth/redirects';
import { useSetSession } from '@/lib/hooks/use-auth';

export function LoginForm({ next }: { next?: string }) {
  const router = useRouter();
  const setSession = useSetSession();
  const form = useForm<LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: '', password: '' },
  });

  const mutation = useMutation({
    mutationFn: login,
    onSuccess: (session) => {
      setSession(session);
      router.replace(safeNextPath(next));
      router.refresh();
    },
    onError: (error) => {
      form.resetField('password');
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
          name="email"
          label="Work email"
          type="email"
          autoComplete="email"
          autoFocus
        />
        <TextField
          control={form.control}
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
        />
        <div className="-mt-2 text-right text-sm">
          <Link href="/forgot-password" className="text-muted-foreground hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </Form>
  );
}
