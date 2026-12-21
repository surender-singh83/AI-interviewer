'use client';

import { useSyncExternalStore } from 'react';

// A shared once-a-second clock (F09-S11 countdown). One interval serves every subscriber and
// stops when none is left; the server render sees 0.

const TICK_MS = 1_000;

let now = 0;
let interval: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  now = Date.now(); // React reads the snapshot again after subscribing
  interval ??= setInterval(() => {
    now = Date.now();
    for (const notify of listeners) notify();
  }, TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && interval) {
      clearInterval(interval);
      interval = null;
    }
  };
}

const getSnapshot = () => now;
const getServerSnapshot = () => 0;

/** Current time in ms, updated every second while mounted (0 before hydration). */
export function useNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
