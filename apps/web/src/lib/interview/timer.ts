import type { SessionState } from '@aiinterviewer/shared';

// F09-S11 — the candidate's countdown. The server's timer is authoritative: every `SessionState`
// carries the remaining seconds at that moment, and the client only counts down from the time the
// snapshot arrived. A refresh or any other response re-syncs it.

type Timer = SessionState['timer'];

/** Remaining time shown as a warning, matching the server's warnings (5 and 1 minute left). */
export const TIME_WARNING_SECONDS = 5 * 60;
export const TIME_CRITICAL_SECONDS = 60;

/** Seconds left at client time `nowMs`, for a snapshot received at client time `syncedAt`. */
export function remainingSeconds(timer: Timer, syncedAt: number, nowMs: number): number {
  if (!timer.running) return timer.remainingSeconds;
  const elapsed = Math.max(0, Math.floor((nowMs - syncedAt) / 1000));
  return Math.max(0, timer.remainingSeconds - elapsed);
}

/** `mm:ss`, or `h:mm:ss` from one hour. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const secs = String(s % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}`
    : `${String(minutes).padStart(2, '0')}:${secs}`;
}

/** The same time in words, for screen readers ("12 minutes 5 seconds left"). */
export function describeRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s === 0) return 'No time left';
  const minutes = Math.floor(s / 60);
  const secs = s % 60;
  const parts = [
    minutes > 0 ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}` : null,
    secs > 0 ? `${secs} ${secs === 1 ? 'second' : 'seconds'}` : null,
  ].filter(Boolean);
  return `${parts.join(' ')} left`;
}

export type TimeLevel = 'normal' | 'warning' | 'critical' | 'up';

export function timeLevel(seconds: number): TimeLevel {
  if (seconds <= 0) return 'up';
  if (seconds <= TIME_CRITICAL_SECONDS) return 'critical';
  if (seconds <= TIME_WARNING_SECONDS) return 'warning';
  return 'normal';
}

/**
 * The notice for a time level, or null when there is nothing to say. It only changes at the
 * thresholds, so a polite live region announces each warning once.
 */
export function timeNotice(level: TimeLevel): string | null {
  switch (level) {
    case 'warning':
      return 'Less than 5 minutes left. The interviewer will close the interview when time runs out.';
    case 'critical':
      return 'Less than 1 minute left.';
    case 'up':
      return 'Time is up. The interviewer is closing the interview.';
    case 'normal':
      return null;
  }
}
