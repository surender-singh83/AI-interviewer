// F09-S12 — the answer the candidate is typing, kept in this tab's sessionStorage so a refresh,
// a crash with tab restore or a lost connection never loses it. sessionStorage (not
// localStorage): it stays with the tab and is gone when the tab is closed, which suits shared
// computers. Cleared once the answer is stored and when the interview is over.

const PREFIX = 'aiinterviewer.interview.draft.';

const keyFor = (sessionId: string) => `${PREFIX}${sessionId}`;

function defaultStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null; // storage blocked (privacy settings): drafts just aren't kept
  }
}

export function readAnswerDraft(sessionId: string, storage = defaultStorage()): string {
  try {
    return storage?.getItem(keyFor(sessionId)) ?? '';
  } catch {
    return '';
  }
}

/** Saves the draft; an empty one removes the entry. */
export function writeAnswerDraft(sessionId: string, text: string, storage = defaultStorage()) {
  try {
    if (text.trim()) storage?.setItem(keyFor(sessionId), text);
    else storage?.removeItem(keyFor(sessionId));
  } catch {
    // quota or blocked storage: the draft is still in the text box
  }
}

export function clearAnswerDraft(sessionId: string, storage = defaultStorage()) {
  writeAnswerDraft(sessionId, '', storage);
}
