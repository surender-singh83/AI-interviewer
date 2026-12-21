'use client';

import { TriangleAlertIcon } from 'lucide-react';
import { useEffect } from 'react';

import { Button } from '@/components/ui/button';

// Nothing is lost on a crash here: every answer is stored on the server, so retrying reloads the chat.
export default function InterviewSessionError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    if (process.env.NODE_ENV === 'development') console.error(error);
  }, [error]);

  return (
    <div role="alert" className="flex flex-col items-center gap-4 py-16 text-center">
      <TriangleAlertIcon className="size-8 text-destructive" />
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">The interview chat stopped unexpectedly</h2>
        <p className="text-sm text-muted-foreground">
          Your answers so far are saved. Reload the chat to continue.
        </p>
      </div>
      <Button onClick={() => retry()}>Reload the chat</Button>
    </div>
  );
}
