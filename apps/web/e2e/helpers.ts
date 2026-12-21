import { expect, type Page } from '@playwright/test';

// Demo data only: every run uses fresh, made-up example.com addresses.

export const PASSWORD = 'Demo-Passw0rd!2026';
export const stamp = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';

export async function signUp(page: Page, who: { org: string; name: string; email: string }) {
  await page.goto('/signup');
  await page.getByLabel('Company name').fill(who.org);
  await page.getByLabel('Your name').fill(who.name);
  await page.getByLabel('Work email').fill(who.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('**/dashboard');
}

export async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/dashboard');
}

/** The interview link from the latest invite email to `to` (Mailpit). */
export async function inviteLinkFor(to: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const list = (await (
          await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)
        ).json()) as { messages?: { ID: string }[] };
        const id = list.messages?.[0]?.ID;
        if (!id) return false;
        const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as {
          Text?: string;
          HTML?: string;
        };
        link = /(https?:\/\/[^\s"<>]+\/interview\/[A-Za-z0-9_-]+)/.exec(
          msg.Text ?? msg.HTML ?? '',
        )?.[1];
        return Boolean(link);
      },
      { timeout: 30_000, message: `invite email to ${to}` },
    )
    .toBe(true);
  return link!;
}

export const ANSWER =
  'Last quarter our billing report took about forty seconds. I ran EXPLAIN ANALYZE, found a sequential scan on the invoices table, and added a composite index on account and issue date. The report dropped to 300 ms, and we accepted slightly slower nightly imports as the trade-off.';
