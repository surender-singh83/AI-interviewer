import { NextResponse, type NextRequest } from 'next/server';

import { contentSecurityPolicy, createNonce } from '../security-headers';

// Must match SESSION_HINT_COOKIE in apps/api/src/modules/auth/auth.cookies.ts.
const SESSION_HINT_COOKIE = 'aii_session';

// Keep in sync with the (recruiter) route group.
const RECRUITER_PREFIXES = [
  '/dashboard',
  '/jobs',
  '/candidates',
  '/applications',
  '/reports',
  '/insights',
  '/settings',
];

const isRecruiterPath = (pathname: string) =>
  RECRUITER_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * Runs before every page render.
 *
 * 1. Route protection for the recruiter app (F04-S11). The API sets an httpOnly `aii_session`
 *    hint cookie alongside the real tokens, with the refresh token's lifetime. No hint →
 *    certainly signed out → redirect to /login?next=…; a hint only means "probably signed in".
 *    The API stays the authority: an expired session still ends at /login via the client's 401
 *    handling. Cookies are shared across ports on localhost; deployed environments need
 *    COOKIE_DOMAIN set to a parent domain of both web and API.
 * 2. Nonce-based Content-Security-Policy (F12-S2): a fresh nonce per request, passed to the
 *    renderer in the request's CSP header (Next.js applies it to its scripts) and `x-nonce`
 *    (read by the root layout), and sent to the browser in the response's CSP header.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (isRecruiterPath(pathname) && !request.cookies.has(SESSION_HINT_COOKIE)) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    url.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(url);
  }

  const nonce = createNonce();
  const csp = contentSecurityPolicy({
    apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
    dev: process.env.NODE_ENV === 'development',
    nonce,
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  // Every page; static assets and image optimisation need no CSP.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
