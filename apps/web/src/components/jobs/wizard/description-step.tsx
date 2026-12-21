'use client';

import {
  JD_UPLOAD_MAX_BYTES,
  JOB_DESCRIPTION_MAX_LENGTH,
  jobDescriptionSchema,
  type Job,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { FileTextIcon, UploadIcon } from 'lucide-react';
import { useRef } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';

import { FormAlert } from '@/components/form/form-alert';
import { TextareaField } from '@/components/form/textarea-field';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { applyFormError, jobDescriptionFileUrl } from '@/lib/api';
import { useUpdateJob, useUploadJobDescription } from '@/lib/hooks/use-jobs';

import { StepActions } from './step-actions';

const schema = z.object({ descriptionText: jobDescriptionSchema });
type Values = z.input<typeof schema>;

const ACCEPT =
  '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Step 2: paste the job description, or upload a PDF/DOCX and edit the extracted text. */
export function DescriptionStep({
  job,
  onSaved,
  onBack,
}: {
  job: Job;
  onSaved: (job: Job) => void;
  onBack: () => void;
}) {
  const update = useUpdateJob(job.id);
  const upload = useUploadJobDescription(job.id);
  const fileInput = useRef<HTMLInputElement>(null);
  const form = useForm<Values, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { descriptionText: job.descriptionText },
  });
  const length = useWatch({ control: form.control, name: 'descriptionText' })?.length ?? 0;

  function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > JD_UPLOAD_MAX_BYTES) {
      toast.error('The file is larger than 5 MB.');
      return;
    }
    upload.mutate(file, {
      onSuccess: (updated) => {
        form.reset({ descriptionText: updated.descriptionText });
        toast.success('Text extracted from the file. Review and edit it below.');
      },
      onError: (err) => toast.error(err.message),
      onSettled: () => {
        if (fileInput.current) fileInput.current.value = '';
      },
    });
  }

  return (
    <Form {...form}>
      <form
        noValidate
        className="grid gap-5"
        onSubmit={form.handleSubmit((values) =>
          update.mutate(values, {
            onSuccess: onSaved,
            onError: (err) => applyFormError(err, form.setError),
          }),
        )}
      >
        <FormAlert>{form.formState.errors.root?.message}</FormAlert>

        <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed p-4">
          <FileTextIcon className="size-5 text-muted-foreground" />
          <div className="min-w-0 flex-1 text-sm">
            <div className="font-medium">Have a JD file?</div>
            <div className="text-muted-foreground">
              Upload a PDF or Word document (max 5 MB). Its text replaces the description below.
            </div>
            {job.jdFile && (
              <a
                href={jobDescriptionFileUrl(job.id)}
                className="mt-1 inline-block truncate text-primary hover:underline"
              >
                Current file: {job.jdFile.originalName}
              </a>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            aria-label="Upload job description file"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <Button
            type="button"
            variant="outline"
            disabled={upload.isPending}
            onClick={() => fileInput.current?.click()}
          >
            <UploadIcon />
            {upload.isPending ? 'Reading file…' : job.jdFile ? 'Replace file' : 'Upload file'}
          </Button>
        </div>

        <TextareaField
          control={form.control}
          name="descriptionText"
          label="Job description"
          placeholder="Responsibilities, requirements, team, what success looks like…"
          className="min-h-72"
          description={`${length.toLocaleString()} / ${JOB_DESCRIPTION_MAX_LENGTH.toLocaleString()} characters. The AI uses this to tailor the interview.`}
        />
        <StepActions pending={update.isPending || upload.isPending} onBack={onBack} />
      </form>
    </Form>
  );
}
