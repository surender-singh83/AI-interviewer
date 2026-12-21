'use client';

import { RESUME_UPLOAD_MAX_BYTES, type Candidate } from '@aiinterviewer/shared';
import { DownloadIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { candidateExportUrl, resumeFileUrl } from '@/lib/api';
import {
  APPLICATION_STATUS_BADGE,
  APPLICATION_STATUS_LABELS,
  candidateName,
  INVITE_STATE_LABELS,
} from '@/lib/candidates/labels';
import { useCandidate, useEraseCandidate, useUploadResume } from '@/lib/hooks/use-candidates';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const fmt = (iso: string | null) => (iso ? dateTime.format(new Date(iso)) : null);
const ACCEPT =
  '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Candidate detail (F06 §5.3): contact, resume, applications with invite history, erase. */
export function CandidateDrawer({
  candidateId,
  onClose,
}: {
  candidateId: string | null;
  onClose: () => void;
}) {
  const { data, isPending, error } = useCandidate(candidateId);

  return (
    <Sheet open={candidateId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {isPending ? (
          <div className="space-y-3 p-4">
            <SheetHeader className="p-0">
              <SheetTitle>Candidate</SheetTitle>
              <SheetDescription className="sr-only">Loading</SheetDescription>
            </SheetHeader>
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : error ? (
          <SheetHeader>
            <SheetTitle>Candidate</SheetTitle>
            <SheetDescription className="text-destructive">{error.message}</SheetDescription>
          </SheetHeader>
        ) : (
          <CandidateDetail candidate={data} onErased={onClose} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function CandidateDetail({ candidate, onErased }: { candidate: Candidate; onErased: () => void }) {
  const upload = useUploadResume();
  const erase = useEraseCandidate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  const name = candidateName(candidate);

  function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > RESUME_UPLOAD_MAX_BYTES) {
      toast.error('The file is larger than 5 MB.');
      return;
    }
    upload.mutate(
      { id: candidate.id, file },
      {
        onSuccess: (updated) =>
          toast.success(
            updated.resumeText
              ? 'Resume uploaded.'
              : 'Resume uploaded, but no text could be read from it (scanned document?).',
          ),
        onError: (err) => toast.error(err.message),
        onSettled: () => {
          if (fileInput.current) fileInput.current.value = '';
        },
      },
    );
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle>{name}</SheetTitle>
        <SheetDescription>
          {candidate.email}
          {candidate.phone ? ` · ${candidate.phone}` : ''}
        </SheetDescription>
      </SheetHeader>

      <div className="space-y-6 px-4 pb-6">
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Resume</h3>
            <div className="flex gap-2">
              {candidate.resume && (
                <Button asChild variant="ghost" size="sm">
                  <a href={resumeFileUrl(candidate.id)}>
                    <DownloadIcon />
                    Download
                  </a>
                </Button>
              )}
              <input
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                className="sr-only"
                aria-label="Upload resume"
                onChange={(e) => onFile(e.target.files?.[0])}
              />
              <Button
                variant="outline"
                size="sm"
                disabled={upload.isPending}
                onClick={() => fileInput.current?.click()}
              >
                <UploadIcon />
                {upload.isPending ? 'Uploading…' : candidate.resume ? 'Replace' : 'Upload'}
              </Button>
            </div>
          </div>
          {candidate.resume ? (
            <>
              <p className="text-xs text-muted-foreground">{candidate.resume.originalName}</p>
              {candidate.resumeText ? (
                <pre className="max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
                  {candidate.resumeText}
                </pre>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No text could be read from this file.
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No resume uploaded.</p>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Jobs</h3>
          {candidate.applications.length === 0 ? (
            <p className="text-sm text-muted-foreground">Not added to any job yet.</p>
          ) : (
            candidate.applications.map((app) => (
              <div key={app.id} className="space-y-2 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <Link
                    href={`/jobs/${app.job.id}/candidates`}
                    className="font-medium hover:underline"
                  >
                    {app.job.title}
                  </Link>
                  <Badge variant={APPLICATION_STATUS_BADGE[app.status]}>
                    {APPLICATION_STATUS_LABELS[app.status]}
                  </Badge>
                </div>
                {app.consentedAt && (
                  <p className="text-xs text-muted-foreground">Consented {fmt(app.consentedAt)}</p>
                )}
                {app.invites.length > 0 && (
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {app.invites.map((invite) => (
                      <li key={invite.id}>
                        Invite {fmt(invite.sentAt) ? `sent ${fmt(invite.sentAt)}` : 'not sent'} ·{' '}
                        <span className="text-foreground">{INVITE_STATE_LABELS[invite.state]}</span>
                        {invite.openedAt && ` · opened ${fmt(invite.openedAt)}`}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))
          )}
        </section>

        <section className="space-y-2 border-t pt-4">
          <h3 className="text-sm font-semibold">Export data</h3>
          <p className="text-sm text-muted-foreground">
            Everything held about this candidate (details, resume text, interviews, scores and
            decisions) as a JSON file, for a data access request.
          </p>
          <Button variant="outline" size="sm" asChild>
            <a href={candidateExportUrl(candidate.id)} download>
              <DownloadIcon />
              Export data
            </a>
          </Button>
        </section>

        <section className="space-y-2 border-t pt-4">
          <h3 className="text-sm font-semibold">Erase data</h3>
          <p className="text-sm text-muted-foreground">
            Permanently deletes this candidate, their resume, invites, consent records, interviews,
            scores, notes and decisions in every job.
          </p>
          <Button variant="destructive" size="sm" onClick={() => setConfirming(true)}>
            <Trash2Icon />
            Erase candidate
          </Button>
        </section>
      </div>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Erase {name}?</DialogTitle>
            <DialogDescription>
              All of their data is deleted permanently. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={erase.isPending}
              onClick={() =>
                erase.mutate(candidate.id, {
                  onSuccess: () => {
                    toast.success(`${name} was erased.`);
                    setConfirming(false);
                    onErased();
                  },
                  onError: (err) => toast.error(err.message),
                })
              }
            >
              {erase.isPending ? 'Erasing…' : 'Erase permanently'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
