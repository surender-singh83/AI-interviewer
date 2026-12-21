import { connection } from 'next/server';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getHealthLive, getHealthReady, isApiError } from '@/lib/api';

function formatUptime(seconds: number): string {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s % 60}s` : `${s}s`;
}

/** Live API health, fetched on the server per request (F03-S4 check). */
export async function ApiStatusCard() {
  await connection(); // health is per-request data; never prerender it at build time

  const [live, ready] = await Promise.allSettled([getHealthLive(), getHealthReady()]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          API status
          {live.status === 'fulfilled' ? (
            <Badge variant="success">Online</Badge>
          ) : (
            <Badge variant="destructive">Offline</Badge>
          )}
        </CardTitle>
        <CardDescription>
          From <code>/health/live</code> and <code>/health/ready</code> via the typed API client.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2 text-sm">
        {live.status === 'fulfilled' ? (
          <p>
            Uptime <span className="font-medium">{formatUptime(live.value.uptimeSeconds)}</span>
          </p>
        ) : (
          <p className="text-destructive">
            {isApiError(live.reason)
              ? `${live.reason.code}: ${live.reason.message}`
              : 'Unexpected error while calling the API.'}
          </p>
        )}
        {ready.status === 'fulfilled' && (
          <div className="flex flex-wrap gap-2">
            {Object.entries(ready.value.checks).map(([name, state]) => (
              <Badge key={name} variant={state === 'up' ? 'success' : 'destructive'}>
                {name}: {state}
              </Badge>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
