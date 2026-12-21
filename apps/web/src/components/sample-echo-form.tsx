'use client';

import { pingEchoRequestSchema, type PingEchoRequest } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { TextField } from '@/components/form/text-field';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { applyServerFieldErrors, postPingEcho } from '@/lib/api';

/**
 * Reference form (F03-S6): shared Zod schema → zodResolver → RHF → TextField,
 * submitted through a TanStack mutation, with server validation errors mapped back to fields.
 */
export function SampleEchoForm() {
  const form = useForm<PingEchoRequest>({
    resolver: zodResolver(pingEchoRequestSchema),
    defaultValues: { message: '' },
  });

  const echo = useMutation({
    mutationFn: postPingEcho,
    onSuccess: (data) => {
      toast.success(`API echoed "${data.echo}" (${data.length} characters)`);
      form.reset();
    },
    onError: (error) => {
      if (!applyServerFieldErrors(error, form.setError)) toast.error(error.message);
    },
  });

  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={form.handleSubmit((values) => echo.mutate(values))}
        className="grid max-w-sm gap-4"
      >
        <TextField
          control={form.control}
          name="message"
          label="Message"
          placeholder="Say something to the API"
          description="1–200 characters. Submit empty or whitespace to see validation."
        />
        <Button type="submit" className="w-fit" disabled={echo.isPending}>
          {echo.isPending ? 'Sending…' : 'Send to API'}
        </Button>
      </form>
    </Form>
  );
}
