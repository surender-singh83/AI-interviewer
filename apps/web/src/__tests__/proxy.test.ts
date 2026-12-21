import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { contentSecurityPolicy, createNonce } from '../../security-headers';
import { config, proxy } from '../proxy';

const req = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : {},
  });

describe('contentSecurityPolicy (F12-S2)', () => {
  it('production: nonce + strict-dynamic, no inline or eval scripts, API-only connect', () => {
    const csp = contentSecurityPolicy({
      apiUrl: 'https://api.example.com/v1',
      dev: false,
      nonce: 'abc123',
    });
    const script = csp.split('; ').find((d) => d.startsWith('script-src'))!;
    expect(script).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).toContain("connect-src 'self' https://api.example.com;");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp).not.toContain('ws:');
  });

  it('development adds eval and the hot-reload websocket', () => {
    const csp = contentSecurityPolicy({ apiUrl: 'http://localhost:4000', dev: true, nonce: 'n' });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain('ws:');
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('nonces are 128-bit base64 and unique', () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(new Set(Array.from({ length: 50 }, createNonce)).size).toBe(50);
  });
});

describe('proxy', () => {
  it('redirects a signed-out visitor of any recruiter page to /login with next', () => {
    for (const path of [
      '/dashboard',
      '/jobs/1?tab=x',
      '/applications/9',
      '/insights',
      '/settings/audit',
    ]) {
      const res = proxy(req(path));
      expect(res.status).toBe(307);
      const to = new URL(res.headers.get('location')!);
      expect(to.pathname).toBe('/login');
      expect(to.searchParams.get('next')).toBe(path);
    }
  });

  it('does not treat lookalike paths as recruiter pages', () => {
    expect(proxy(req('/jobsboard')).status).toBe(200);
  });

  it('passes signed-in and public pages through with a fresh nonce CSP', () => {
    const a = proxy(req('/dashboard', 'aii_session=1'));
    const b = proxy(req('/interview/tok'));
    for (const res of [a, b]) {
      expect(res.status).toBe(200);
      expect(res.headers.get('content-security-policy')).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
      // The renderer receives the nonce through the overridden request headers.
      expect(res.headers.get('x-middleware-request-x-nonce')).toBeTruthy();
    }
    expect(a.headers.get('content-security-policy')).not.toBe(
      b.headers.get('content-security-policy'),
    );
  });

  it('skips static assets', () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    expect(re.test('/_next/static/chunk.js')).toBe(false);
    expect(re.test('/login')).toBe(true);
  });
});
