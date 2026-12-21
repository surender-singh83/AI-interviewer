export const DEFAULT_AFTER_LOGIN = '/dashboard';

/**
 * Only allow in-app paths as a post-login destination (prevents open redirects such as
 * `?next=https://evil.example` or `?next=//evil.example`).
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) {
    return DEFAULT_AFTER_LOGIN;
  }
  return next;
}

export function loginUrl(next?: string): string {
  return next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
}
