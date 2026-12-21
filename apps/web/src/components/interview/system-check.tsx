'use client';

import { CheckCircle2Icon, CircleAlertIcon, XCircleIcon } from 'lucide-react';
import { useSyncExternalStore } from 'react';

import {
  runSystemCheck,
  systemCheckPasses,
  type BrowserEnv,
  type SystemCheckItem,
} from '@/lib/interview/system-check';
import { cn } from '@/lib/utils';

// F09 §5.4 — the browser check on the "You're all set" card. Re-runs when the connection changes.

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

let cached: { key: string; items: SystemCheckItem[] } | null = null;

function getSnapshot(): SystemCheckItem[] {
  let storage: BrowserEnv['sessionStorage'] = null;
  try {
    storage = window.sessionStorage;
  } catch {
    // blocked
  }
  // Named one by one: browser globals are not enumerable, so spreading `globalThis` loses them.
  const items = runSystemCheck({
    ReadableStream: globalThis.ReadableStream,
    TextDecoder: globalThis.TextDecoder,
    AbortController: globalThis.AbortController,
    Response: globalThis.Response,
    sessionStorage: storage,
    navigator: globalThis.navigator,
  });
  const key = items.map((i) => Number(i.ok)).join('');
  // The same array while nothing changed: useSyncExternalStore needs a stable snapshot.
  if (cached?.key !== key) cached = { key, items };
  return cached.items;
}

const getServerSnapshot = () => null;

/** Runs the browser check; `null` before it has run (server render). */
export function useSystemCheck(): SystemCheckItem[] | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function SystemCheckList({ items }: { items: SystemCheckItem[] }) {
  return (
    <ul className="space-y-2 text-sm" aria-label="Browser check" data-testid="system-check">
      {items.map((item) => {
        const Icon = item.ok ? CheckCircle2Icon : item.required ? XCircleIcon : CircleAlertIcon;
        return (
          <li key={item.id} className="flex gap-2" data-check={item.id} data-ok={item.ok}>
            <Icon
              aria-hidden
              className={cn(
                'mt-0.5 size-4 shrink-0',
                item.ok ? 'text-success' : item.required ? 'text-destructive' : 'text-warning',
              )}
            />
            <span>
              <span className={cn(!item.ok && 'font-medium')}>{item.label}</span>
              <span className="sr-only">{item.ok ? ': yes' : ': no'}</span>
              {!item.ok && <span className="block text-muted-foreground">{item.help}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export { systemCheckPasses };
