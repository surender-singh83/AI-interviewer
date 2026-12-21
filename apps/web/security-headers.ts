/**
 * F12-S2 — security headers for the web app.
 *
 * The Content-Security-Policy is per request: `src/proxy.ts` makes a fresh nonce for every page
 * and Next.js puts it on its own scripts (and next-themes' inline script, via the root layout).
 * `'strict-dynamic'` lets those trusted scripts load the app's chunks, so `script-src` needs no
 * `'unsafe-inline'`. Styles keep `'unsafe-inline'`: Radix and Sonner set inline `style`
 * attributes, which a nonce cannot cover, and styles cannot run code. Development adds
 * `'unsafe-eval'` (React's debug stacks) and the websocket used for hot reload.
 *
 * The other headers are static and come from next.config.ts `headers()`.
 */
export function contentSecurityPolicy(options: { apiUrl: string; dev: boolean; nonce: string }) {
  const api = new URL(options.apiUrl).origin;
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${options.nonce}' 'strict-dynamic'${options.dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${api}${options.dev ? ' ws: wss:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(options.dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

/** A fresh, unguessable nonce (128 random bits, base64). */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

export function securityHeaders(options: { dev: boolean }) {
  return [
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    ...(options.dev
      ? []
      : [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' }]),
  ];
}
