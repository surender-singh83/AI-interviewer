'use client';

import { candidateInputSchema, RESUME_UPLOAD_MAX_BYTES } from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { UserPlusIcon } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

import { FormAlert } from '@/components/form/form-alert';
import { TextField } from '@/components/form/text-field';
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
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { applyFormError } from '@/lib/api';
import { candidateName } from '@/lib/candidates/labels';
import { useCreateApplication, useUploadResume } from '@/lib/hooks/use-candidates';

type Values = z.input<typeof candidateInputSchema>;
const EMPTY: Values = { firstName: '', lastName: '', email: '', phone: '' };
const ACCEPT =
  '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Adds a candidate (new, or an existing one with the same email) to a job, with an optional resume. */
export function AddCandidateDialog({ jobId, disabled }: { jobId: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [resume, setResume] = useState<File | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const create = useCreateApplication(jobId);
  const upload = useUploadResume();
  const form = useForm<Values, unknown, z.output<typeof candidateInputSchema>>({
    resolver: zodResolver(candidateInputSchema),
    defaultValues: EMPTY,
  });

  function reset() {
    form.reset(EMPTY);
    setResume(null);
    setResumeError(null);
  }

  function pickResume(file: File | undefined) {
    setResumeError(null);
    if (file && file.size > RESUME_UPLOAD_MAX_BYTES) {
      setResumeError('The file is larger than 5 MB.');
      setResume(null);
      return;
    }
    setResume(file ?? null);
  }

  async function onSubmit(values: z.output<typeof candidateInputSchema>) {
    let result;
    try {
      result = await create.mutateAsync({ candidate: values });
    } catch (err) {
      applyFormError(err, form.setError);
      return;
    }
    const name = candidateName(result.application.candidate);
    toast.success(
      result.candidateCreated
        ? `${name} was added to this job.`
        : `${name} was already a candidate. Added to this job with their existing details.`,
    );
    if (resume) {
      try {
        await upload.mutateAsync({ id: result.application.candidate.id, file: resume });
      } catch (err) {
        toast.error(
          `The candidate was added, but the resume upload failed: ${err instanceof Error ? err.message : 'unknown error'}`,
        );
      }
    }
    reset();
    setOpen(false);
  }

  const pending = create.isPending || upload.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={disabled}>
          <UserPlusIcon />
          Add candidate
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add candidate</DialogTitle>
          <DialogDescription>
            If someone with this email is already a candidate, they are added with their existing
            details.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form noValidate className="grid gap-4" onSubmit={form.handleSubmit(onSubmit)}>
            <FormAlert>{form.formState.errors.root?.message}</FormAlert>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="firstName" label="First name" />
              <TextField control={form.control} name="lastName" label="Last name" />
            </div>
            <TextField
              control={form.control}
              name="email"
              label="Email"
              type="email"
              placeholder="jane.doe@example.com"
            />
            <TextField control={form.control} name="phone" label="Phone (optional)" type="tel" />
            <div className="grid gap-2">
              <Label htmlFor="resume-file">Resume (optional)</Label>
              <Input
                id="resume-file"
                type="file"
                accept={ACCEPT}
                onChange={(e) => pickResume(e.target.files?.[0])}
              />
              <p className="text-sm text-muted-foreground">
                PDF or Word, max 5 MB. Its text helps tailor the interview questions.
              </p>
              {resumeError && <p className="text-sm text-destructive">{resumeError}</p>}
            </div>
            <DialogFooter>
              <Button type="submit" disabled={pending}>
                {pending ? 'Adding…' : 'Add candidate'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
