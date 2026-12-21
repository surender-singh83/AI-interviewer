'use client';

import { RefreshCwIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useHealthLive } from '@/lib/hooks/use-health';

/**
 * Same health check as ApiStatusCard, but from the browser via TanStack Query —
 * proves CORS + credentials work end to end (F03-S5).
 */
export function BrowserApiCheck() {
  const { data, error, isPending, isFetching, refetch, dataUpdatedAt } = useHealthLive();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Browser → API
          {isPending ? (
            <Skeleton className="h-5 w-14" />
          ) : data ? (
            <Badge variant="success">Reachable</Badge>
          ) : (
            <Badge variant="destructive">Unreachable</Badge>
          )}
        </CardTitle>
        <CardDescription>
          {error
            ? error.message
            : data
              ? `Checked at ${new Date(dataUpdatedAt).toLocaleTimeString()} · refreshes every 15s`
              : 'Calling /health/live from your browser…'}
        </CardDescription>
        <CardAction>
          <Button
            variant="outline"
            size="icon"
            aria-label="Check again"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            <RefreshCwIcon className={isFetching ? 'animate-spin' : undefined} />
          </Button>
        </CardAction>
      </CardHeader>
    </Card>
  );
}
