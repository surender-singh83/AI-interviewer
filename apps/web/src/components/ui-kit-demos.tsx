'use client';

import { BriefcaseIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { EmptyState } from '@/components/states/empty-state';
import { Button } from '@/components/ui/button';

/** Toast variants (F03-S7). */
export function ToastDemo() {
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => toast('Interview plan saved')}>
        Default
      </Button>
      <Button variant="outline" onClick={() => toast.success('Invite sent')}>
        Success
      </Button>
      <Button variant="outline" onClick={() => toast.error('Could not reach the server')}>
        Error
      </Button>
    </div>
  );
}

export function EmptyStateDemo() {
  return (
    <EmptyState
      icon={BriefcaseIcon}
      title="No jobs yet"
      description="Create your first job to generate an interview plan."
      action={<Button onClick={() => toast('Job creation arrives in F05')}>Create job</Button>}
    />
  );
}

/** Throws during render so the nearest error.tsx boundary takes over (F03-S7 check). */
export function ErrorBoundaryDemo() {
  const [shouldThrow, setShouldThrow] = useState(false);
  if (shouldThrow) throw new Error('Forced error from the UI kit');

  return (
    <Button variant="destructive" onClick={() => setShouldThrow(true)}>
      Throw a render error
    </Button>
  );
}
