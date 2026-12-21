'use client';

import { Button } from '@/components/ui/button';

/** Footer of a wizard step: optional Back, and the submit button of the step's form. */
export function StepActions({
  pending,
  submitLabel = 'Save & continue',
  onBack,
}: {
  pending: boolean;
  submitLabel?: string;
  onBack?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-t pt-4">
      {onBack ? (
        <Button type="button" variant="ghost" onClick={onBack} disabled={pending}>
          Back
        </Button>
      ) : (
        <span />
      )}
      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : submitLabel}
      </Button>
    </div>
  );
}
