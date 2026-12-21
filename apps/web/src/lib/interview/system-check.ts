// F09 §5.4 (with S12) — a quick check before the interview opens: can this browser run the live
// chat? Streaming replies are required; storage and the connection are only advised.

export interface SystemCheckItem {
  id: 'streaming' | 'storage' | 'online';
  label: string;
  ok: boolean;
  /** A failed required check blocks opening the interview. */
  required: boolean;
  help: string;
}

/** What the check reads from the browser (injected in tests). */
export interface BrowserEnv {
  ReadableStream?: unknown;
  TextDecoder?: unknown;
  AbortController?: unknown;
  Response?: { prototype: object };
  sessionStorage?: Pick<Storage, 'setItem' | 'getItem' | 'removeItem'> | null;
  navigator?: { onLine?: boolean };
}

function storageWorks(storage: BrowserEnv['sessionStorage']): boolean {
  try {
    if (!storage) return false;
    const key = 'aiinterviewer.check';
    storage.setItem(key, '1');
    const ok = storage.getItem(key) === '1';
    storage.removeItem(key);
    return ok;
  } catch {
    return false;
  }
}

export function runSystemCheck(env: BrowserEnv): SystemCheckItem[] {
  const streaming =
    typeof env.ReadableStream === 'function' &&
    typeof env.TextDecoder === 'function' &&
    typeof env.AbortController === 'function' &&
    !!env.Response &&
    'body' in env.Response.prototype;
  return [
    {
      id: 'streaming',
      label: 'Browser supports the live chat',
      ok: streaming,
      required: true,
      help: 'Please use a recent version of Chrome, Edge, Firefox or Safari.',
    },
    {
      id: 'storage',
      label: 'Unsent answers can be kept in this tab',
      ok: storageWorks(env.sessionStorage),
      required: false,
      help: 'Your browser blocks site storage, so a refresh may lose an answer you have not sent yet.',
    },
    {
      id: 'online',
      label: 'Connected to the internet',
      ok: env.navigator?.onLine !== false,
      required: false,
      help: 'You seem to be offline. Reconnect before you start; the chat also reconnects by itself.',
    },
  ];
}

export const systemCheckPasses = (items: SystemCheckItem[]) =>
  items.every((i) => i.ok || !i.required);
