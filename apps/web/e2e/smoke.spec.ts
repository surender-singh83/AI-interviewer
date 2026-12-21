import { expect, test } from '@playwright/test';

import { signUp, stamp } from './helpers';

// Smoke (every PR): the stack is up, a new organisation can sign up and reach its dashboard, the
// candidate privacy notice is public, and the security headers hold — including the nonce CSP,
// with no script blocked by it (which would also break hydration and the steps above).
test('@smoke sign up, dashboard, public notice', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /Content Security Policy/i.test(msg.text())) {
      violations.push(msg.text());
    }
  });

  const s = stamp();
  await signUp(page, {
    org: `E2E Smoke ${s}`,
    name: 'Sam Smoke',
    email: `sam.smoke.${s}@example.com`,
  });
  await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible();

  const res = await page.goto('/candidate-privacy');
  const headers = res?.headers() ?? {};
  expect(headers['x-frame-options']).toBe('DENY');
  const script = (headers['content-security-policy'] ?? '')
    .split('; ')
    .find((d) => d.startsWith('script-src'));
  expect(script).toMatch(/'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(script).not.toContain('unsafe-inline');
  await expect(page.getByRole('heading', { name: 'Your data and AI interviews' })).toBeVisible();

  expect(violations).toEqual([]);
});
