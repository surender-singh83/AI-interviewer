// F09-S8/S10 — the id that names this browser tab to the live interview API. Kept in
// sessionStorage, so a refresh stays the same tab while a second tab gets its own id.

const KEY = 'aiinterviewer.interview.connection';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type TabStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function interviewConnectionId(storage?: TabStorage): string {
  let id: string | null = null;
  try {
    id = (storage ?? sessionStorage).getItem(KEY);
  } catch {
    // Storage can be blocked (privacy settings): fall back to an id for this page load.
  }
  if (id && UUID.test(id)) return id;
  const fresh = crypto.randomUUID();
  try {
    (storage ?? sessionStorage).setItem(KEY, fresh);
  } catch {
    // See above.
  }
  return fresh;
}
