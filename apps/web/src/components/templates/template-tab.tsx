'use client';

import type { TemplateListItem, TemplateStatus } from '@aiinterviewer/shared';
import {
  CheckCircle2Icon,
  CopyPlusIcon,
  ListChecksIcon,
  LockIcon,
  Loader2Icon,
  RefreshCwIcon,
  SparklesIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { FormAlert } from '@/components/form/form-alert';
import { EmptyState } from '@/components/states/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { useCanEditJobs, useJob } from '@/lib/hooks/use-jobs';
import {
  isGenerating,
  useApproveTemplate,
  useCreateTemplateDraft,
  useGenerateTemplate,
  useTemplate,
  useTemplates,
} from '@/lib/hooks/use-templates';
import {
  defaultVersionId,
  generateBlocker,
  TEMPLATE_ERROR_MESSAGES,
  TEMPLATE_STATUS_BADGE,
  TEMPLATE_STATUS_LABELS,
  templateTotals,
  versionLabel,
} from '@/lib/templates/labels';

import { ApproveDialog } from './editor/approve-dialog';
import { TemplateView } from './template-view';

/** Toasts once when a version this tab watched finishes generating. */
function useGenerationToasts(versions: TemplateListItem[] | undefined) {
  const previous = useRef(new Map<string, TemplateStatus>());
  useEffect(() => {
    if (!versions) return;
    for (const v of versions) {
      if (previous.current.get(v.id) === 'GENERATING') {
        if (v.status === 'DRAFT') toast.success(`Interview plan v${v.version} is ready to review.`);
        if (v.status === 'FAILED') toast.error(`Generating plan v${v.version} failed.`);
      }
    }
    previous.current = new Map(versions.map((v) => [v.id, v.status]));
  }, [versions]);
}

/** Template tab (F08-S8…S10): version picker, generate + progress, the plan, approve / new draft. */
export function TemplateTab({ jobId }: { jobId: string }) {
  const { data: job } = useJob(jobId);
  const { data: versions, isPending, error } = useTemplates(jobId);
  const generate = useGenerateTemplate(jobId);
  const canEdit = useCanEditJobs();
  const [selectedId, setSelectedId] = useState<string>();
  const [approving, setApproving] = useState(false);
  useGenerationToasts(versions);
  const selected =
    versions?.find((v) => v.id === selectedId) ??
    versions?.find((v) => v.id === defaultVersionId(versions));
  const { data: template } = useTemplate(selected?.id, selected?.status);
  const approve = useApproveTemplate(jobId, selected?.id ?? '');
  const newDraft = useCreateTemplateDraft(jobId);

  if (isPending) return <Skeleton className="h-96 w-full" />;
  if (error) return <FormAlert>{error.message}</FormAlert>;

  const blocker = job ? generateBlocker(job) : null;
  const running = isGenerating(versions);
  const archived = job?.status === 'ARCHIVED';
  const approvedVersion = versions.find((v) => v.status === 'APPROVED');

  const start = () =>
    generate.mutate(undefined, {
      onSuccess: (created) => setSelectedId(created.id),
      onError: (err) => toast.error(err.message),
    });

  const generateButton = canEdit && (
    <Button
      onClick={start}
      disabled={!!blocker || running || generate.isPending}
      title={blocker ?? (running ? 'A plan is already being generated.' : undefined)}
      variant={versions.length ? 'outline' : 'default'}
    >
      {generate.isPending || running ? (
        <Loader2Icon className="animate-spin" />
      ) : versions.length ? (
        <RefreshCwIcon />
      ) : (
        <SparklesIcon />
      )}
      {versions.length ? 'Generate new version' : 'Generate interview plan'}
    </Button>
  );

  if (!selected) {
    return (
      <EmptyState
        icon={ListChecksIcon}
        title="No interview plan yet"
        description={
          blocker ??
          (canEdit
            ? 'The AI drafts sections, questions and a scoring rubric from this job’s skills and settings. You review and approve it before any candidate is invited.'
            : 'A recruiter has not generated an interview plan for this job yet.')
        }
        action={generateButton}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="template-version" className="sr-only">
          Version
        </label>
        <div className="w-48">
          <NativeSelect
            id="template-version"
            value={selected.id}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                {versionLabel(v)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Badge variant={TEMPLATE_STATUS_BADGE[selected.status]}>
          {TEMPLATE_STATUS_LABELS[selected.status]}
        </Badge>
        {selected.approvedAt && (
          <span className="text-sm text-muted-foreground">
            Approved {new Date(selected.approvedAt).toLocaleDateString()}
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          {generateButton}
          {canEdit &&
            !archived &&
            (selected.status === 'APPROVED' || selected.status === 'SUPERSEDED') && (
              <Button
                variant="outline"
                disabled={newDraft.isPending}
                onClick={() =>
                  newDraft.mutate(selected.id, {
                    onSuccess: (draft) => {
                      setSelectedId(draft.id);
                      toast.success(
                        `Draft v${draft.version} created from v${selected.version}. Approve it to replace the plan in use.`,
                      );
                    },
                    onError: (err) => toast.error(err.message),
                  })
                }
              >
                <CopyPlusIcon />
                {newDraft.isPending ? 'Creating draft…' : 'Edit as new draft'}
              </Button>
            )}
          {canEdit && !archived && selected.status === 'DRAFT' && (
            <Button disabled={!template || approve.isPending} onClick={() => setApproving(true)}>
              <CheckCircle2Icon />
              Approve
            </Button>
          )}
        </div>
      </div>
      {blocker && canEdit && <p className="text-sm text-muted-foreground">{blocker}</p>}
      {selected.status === 'APPROVED' && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LockIcon className="size-4" />
          This plan is approved and locked: every new interview for this job uses it.
          {canEdit && !archived && ' To change it, use “Edit as new draft”.'}
        </p>
      )}
      {selected.status === 'SUPERSEDED' && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LockIcon className="size-4" />
          Replaced by a newer approved version. Kept read-only for interviews that used it.
        </p>
      )}
      {approving && template && template.id === selected.id && (
        <ApproveDialog
          version={selected.version}
          approvedVersion={approvedVersion?.version}
          flaggedQuestions={templateTotals(template).flaggedQuestions}
          onClose={() => setApproving(false)}
          onApprove={async (acknowledge) => {
            await approve.mutateAsync(acknowledge);
            setApproving(false);
            toast.success(`Interview plan v${selected.version} approved.`);
          }}
        />
      )}

      {selected.status === 'GENERATING' ? (
        <GenerationProgress version={selected.version} />
      ) : selected.status === 'FAILED' ? (
        <FormAlert>
          {TEMPLATE_ERROR_MESSAGES[selected.errorCode ?? 'INTERNAL']}
          {canEdit && !blocker && ' Use “Generate new version” to try again.'}
        </FormAlert>
      ) : (
        <TemplateView
          templateId={selected.id}
          status={selected.status}
          job={job}
          editable={canEdit && selected.status === 'DRAFT' && job?.status !== 'ARCHIVED'}
        />
      )}
    </div>
  );
}

function GenerationProgress({ version }: { version: number }) {
  return (
    <Card aria-busy="true">
      <CardContent className="space-y-4">
        <div role="status" className="flex items-center gap-3">
          <Loader2Icon className="size-5 animate-spin text-primary" />
          <div>
            <p className="font-medium">Generating interview plan v{version}…</p>
            <p className="text-sm text-muted-foreground">
              Usually under a minute. You can leave this page; the plan keeps generating.
            </p>
          </div>
        </div>
        <div className="space-y-3">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-5/6" />
        </div>
      </CardContent>
    </Card>
  );
}
