'use client';

import { useState } from 'react';

import { FormAlert } from '@/components/form/form-alert';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { approvalRefusal, editErrorMessage } from '@/lib/templates/errors';

import { FormDialog } from './editor-dialogs';

/**
 * Approve a draft (F08-S10). The API checks the plan against the job's current settings; its
 * problems are listed here. Flagged questions need an explicit acknowledgement.
 */
export function ApproveDialog({
  version,
  approvedVersion,
  flaggedQuestions,
  onApprove,
  onClose,
}: {
  version: number;
  /** The version in use now, superseded on approval. */
  approvedVersion: number | undefined;
  flaggedQuestions: number;
  onApprove: (acknowledgeComplianceFlags: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [flagged, setFlagged] = useState(flaggedQuestions);
  const [acknowledged, setAcknowledged] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function approve() {
    setPending(true);
    setError(undefined);
    setProblems([]);
    try {
      await onApprove(acknowledged);
      return;
    } catch (err) {
      const refusal = approvalRefusal(err);
      if (refusal && 'problems' in refusal) setProblems(refusal.problems);
      else if (refusal) setFlagged(refusal.flaggedQuestions);
      else setError(editErrorMessage(err));
    }
    setPending(false);
  }

  return (
    <FormDialog
      title={`Approve interview plan v${version}?`}
      description={
        <>
          Every candidate invited from now on is interviewed with this plan.
          {approvedVersion !== undefined &&
            ` v${approvedVersion} is replaced (kept as superseded).`}{' '}
          Approved plans are locked; to change one later, start a new draft from it.
        </>
      }
      onClose={onClose}
    >
      <FormAlert>{error}</FormAlert>
      {problems.length > 0 && (
        <div
          role="alert"
          className="space-y-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <p className="font-medium">Fix these first:</p>
          <ul className="list-disc space-y-1 pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {flagged > 0 && (
        <label className="flex items-start gap-3 rounded-md border border-warning bg-warning/10 px-3 py-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-primary"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          <span>
            {flagged === 1 ? '1 question still has' : `${flagged} questions still have`} compliance
            flags. I reviewed {flagged === 1 ? 'it' : 'them'}, and the plan only assesses
            job-related skills.
          </span>
        </label>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={() => void approve()}
          disabled={pending || (flagged > 0 && !acknowledged)}
        >
          {pending ? 'Approving…' : `Approve v${version}`}
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}
