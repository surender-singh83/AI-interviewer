'use client';

import { TriangleAlertIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';

import { Button } from '@/components/ui/button';

/**
 * Body of every `error.tsx` boundary. Shows a generic message (server errors are already
 * redacted by Next.js) plus the digest so support can match it to server logs.
 */
export function ErrorState({
  error,
  retry,
  homeHref = '/',
}: {
  error: unknown;
  retry: () => void;
  homeHref?: string;
}) {
  useEffect(() => {
    // Error reporting (Sentry or similar) is decided in F12/F14; dev console only for now.
    if (process.env.NODE_ENV === 'development') console.error(error);
  }, [error]);

  const digest =
    error instanceof Error && 'digest' in error && typeof error.digest === 'string'
      ? error.digest
      : undefined;

  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-16 text-center"
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-destructive/10">
        <TriangleAlertIcon className="size-6 text-destructive" />
      </span>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Something went wrong</h2>
        <p className="text-sm text-muted-foreground">
          The page hit an unexpected error. Try again, and if it keeps happening, contact support.
        </p>
        {digest && <p className="font-mono text-xs text-muted-foreground">Reference: {digest}</p>}
      </div>
      <div className="flex gap-2">
        <Button onClick={() => retry()}>Try again</Button>
        <Button variant="outline" asChild>
          <Link href={homeHref}>Go home</Link>
        </Button>
      </div>
    </div>
  );
}
