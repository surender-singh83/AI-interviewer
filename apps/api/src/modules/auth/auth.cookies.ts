import { API_V1_PREFIX } from '@aiinterviewer/shared';
import type { CookieOptions, Response } from 'express';

import type { AppConfig } from '../../config';

/** Short-lived JWT, sent with every API request. */
export const ACCESS_COOKIE = 'aii_access';
/** Long-lived opaque token, only ever sent to the auth routes (narrow path). */
export const REFRESH_COOKIE = 'aii_refresh';
/**
 * Non-secret "a session probably exists" hint with the refresh token's lifetime and `Path=/`.
 * The web app's proxy reads it to decide whether to redirect to /login without calling the API;
 * the refresh cookie itself is not visible there because of its narrow path.
 */
export const SESSION_HINT_COOKIE = 'aii_session';

export const REFRESH_COOKIE_PATH = `${API_V1_PREFIX}/auth`;

type AuthConfig = AppConfig['auth'];

function baseOptions(config: AuthConfig): CookieOptions {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
  };
}

export function setSessionCookies(
  res: Response,
  config: AuthConfig,
  tokens: { accessToken: string; refreshToken: string },
): void {
  const base = baseOptions(config);
  const refreshMaxAge = config.refreshTokenTtlDays * 24 * 60 * 60 * 1000;
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...base,
    path: '/',
    maxAge: config.accessTokenTtlSeconds * 1000,
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...base,
    path: REFRESH_COOKIE_PATH,
    maxAge: refreshMaxAge,
  });
  res.cookie(SESSION_HINT_COOKIE, '1', { ...base, path: '/', maxAge: refreshMaxAge });
}

export function clearSessionCookies(res: Response, config: AuthConfig): void {
  const base = baseOptions(config);
  res.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_COOKIE_PATH });
  res.clearCookie(SESSION_HINT_COOKIE, { ...base, path: '/' });
}

/** Reads a cookie parsed by cookie-parser; ignores anything that is not a non-empty string. */
export function readCookie(cookies: unknown, name: string): string | undefined {
  if (!cookies || typeof cookies !== 'object') return undefined;
  const value = (cookies as Record<string, unknown>)[name];
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 ? value : undefined;
}
