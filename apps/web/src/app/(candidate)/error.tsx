'use client';

import { TriangleAlertIcon } from 'lucide-react';
import { useEffect } from 'react';

import { Button } from '@/components/ui/button';

// Candidates have no "home" in the app, so this offers retry only and never shows technical detail.
export default function CandidateError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    if (process.env.NODE_ENV === 'development') console.error(error);
  }, [error]);

  return (
    <div role="alert" className="flex flex-col items-center gap-4 py-16 text-center">
      <TriangleAlertIcon className="size-8 text-destructive" />
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">We hit a problem loading your interview</h2>
        <p className="text-sm text-muted-foreground">Please try again in a moment.</p>
      </div>
      <Button onClick={() => retry()}>Try again</Button>
    </div>
  );
}
