import type { RecordSessionEventRequest } from '@aiinterviewer/shared';

// F09-S13 — what the candidate's browser reports during the interview: the interview tab being
// hidden and shown again (with how long it was away), and text pasted into the answer box
// (its length only). Pure helpers; the hook wires them to the page.

const MAX_HIDDEN_SECONDS = 86_400;

/** Tracks tab visibility; turns each change into the event to report (or null). */
export function createVisibilityTracker() {
  let hiddenAt: number | null = null;
  return {
    hidden(nowMs: number): RecordSessionEventRequest | null {
      if (hiddenAt !== null) return null; // already hidden: report once
      hiddenAt = nowMs;
      return { type: 'TAB_HIDDEN' };
    },
    visible(nowMs: number): RecordSessionEventRequest | null {
      if (hiddenAt === null) return null; // was never reported hidden
      const seconds = Math.round(Math.max(0, nowMs - hiddenAt) / 1000);
      hiddenAt = null;
      return { type: 'TAB_VISIBLE', hiddenSeconds: Math.min(seconds, MAX_HIDDEN_SECONDS) };
    },
  };
}

/** A paste into the answer box: its length only, never the text. Empty pastes are not reported. */
export function pasteEvent(pastedText: string): RecordSessionEventRequest | null {
  return pastedText.length > 0 ? { type: 'PASTE', chars: pastedText.length } : null;
}
