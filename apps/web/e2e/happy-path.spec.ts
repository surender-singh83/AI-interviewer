import { expect, test } from '@playwright/test';

import { ANSWER, inviteLinkFor, signIn, signUp, stamp } from './helpers';

// F13-S7 — the critical journey through the real UI, with the demo AI:
// recruiter signs up → creates a job → generates and approves the interview plan → opens the job
// → adds a candidate and sends the invite; the candidate opens the emailed link → consents →
// completes the chat interview; the worker evaluates it; the recruiter reads the evidence-backed
// report and records a decision. Demo data only.

test('recruiter and candidate happy path', async ({ page, browser }) => {
  const s = stamp();
  const recruiter = {
    org: `E2E Org ${s}`,
    name: 'Riley Recruiter',
    email: `riley.${s}@example.com`,
  };
  const candidateEmail = `jane.doe.${s}@example.com`;

  await test.step('recruiter signs up', async () => {
    await signUp(page, recruiter);
  });

  let jobUrl = '';
  await test.step('creates a job with the wizard', async () => {
    await page.goto('/jobs/new');
    await page.getByLabel('Job title').fill('Backend Engineer');
    await page.getByRole('button', { name: 'Create draft & continue' }).click();

    await page
      .getByRole('textbox', { name: 'Job description' })
      .fill(
        'Build and run Node.js services backed by PostgreSQL. Design APIs, tune slow queries, review code and mentor other engineers.',
      );
    await page.getByRole('button', { name: 'Save & continue' }).click();

    for (const [i, skill] of ['PostgreSQL', 'Node.js'].entries()) {
      await page.getByRole('button', { name: 'Add skill' }).first().click();
      await page.getByRole('textbox', { name: 'Skill' }).nth(i).fill(skill);
    }
    await page.getByRole('button', { name: 'Save & continue' }).click();
    await page.getByRole('button', { name: 'Save & finish' }).click();
    await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/);
    jobUrl = page.url();
  });

  await test.step('generates and approves the interview plan', async () => {
    await page.goto(`${jobUrl}/template`);
    await page.getByRole('button', { name: 'Generate interview plan' }).click();
    const approve = page.getByRole('button', { name: 'Approve', exact: true });
    await approve.waitFor({ timeout: 60_000 });
    await approve.click();
    const dialog = page.getByRole('dialog');
    const ack = dialog.getByRole('checkbox');
    if (await ack.count()) await ack.check();
    await dialog.getByRole('button', { name: /approve/i }).click();
    await expect(page.getByText(/Approved \d/)).toBeVisible();
  });

  await test.step('opens the job', async () => {
    await page.getByRole('button', { name: 'Open job' }).click();
    await expect(page.getByText('Job is now open')).toBeVisible();
  });

  await test.step('adds a candidate and sends the invite', async () => {
    await page.goto(`${jobUrl}/candidates`);
    await page.getByRole('button', { name: 'Add candidate' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('First name').fill('Jane');
    await dialog.getByLabel('Last name').fill('Doe');
    await dialog.getByLabel('Email').fill(candidateEmail);
    await dialog.getByRole('button', { name: 'Add candidate' }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Actions for Jane Doe' }).click();
    await page.getByRole('menuitem', { name: 'Send invite' }).click();
    await expect(page.getByRole('cell', { name: /Invited/ }).first()).toBeVisible();
  });

  await test.step('candidate completes the interview from the emailed link', async () => {
    const link = await inviteLinkFor(candidateEmail);
    const candidate = await (await browser.newContext()).newPage();
    await candidate.goto(link);
    await expect(candidate.getByTestId('ai-disclosure')).toBeVisible();
    await candidate.getByLabel('I have read the above and agree to take this interview.').check();
    await candidate.getByRole('button', { name: 'Start interview' }).click();
    await candidate.getByRole('link', { name: 'Open the interview' }).click();

    const box = candidate.getByRole('textbox', { name: 'Your answer' });
    const finished = candidate.getByTestId('interview-finished');
    for (let i = 0; i < 12; i += 1) {
      const next = await Promise.race([
        box
          .and(candidate.locator(':enabled'))
          .waitFor({ timeout: 45_000 })
          .then(() => 'answer'),
        finished.waitFor({ timeout: 45_000 }).then(() => 'done'),
      ]);
      if (next === 'done') break;
      await box.fill(ANSWER);
      await candidate.getByRole('button', { name: 'Send answer' }).click();
      await expect(box).toHaveValue('');
    }
    await expect(finished).toBeVisible();
    await candidate.context().close();
  });

  await test.step('recruiter reviews the evaluated report and advances the candidate', async () => {
    await signIn(page, recruiter.email);
    await page.goto(`${jobUrl}/results`);
    const row = page.getByRole('link', { name: 'Jane Doe' });
    await expect
      .poll(
        async () => {
          await page.reload();
          return page.getByText('Evaluated').first().isVisible();
        },
        { timeout: 90_000, intervals: [2_000] },
      )
      .toBe(true);
    await row.first().click();
    await page.waitForURL(/\/applications\/[0-9a-f-]{36}/);
    await expect(page.getByText('AI-assisted — requires human review').first()).toBeVisible();
    await expect(page.getByText('PostgreSQL', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Overall score')).toBeVisible();
    await page.getByRole('button', { name: /^Advance/ }).click();
    const confirm = page.getByRole('dialog');
    if (await confirm.isVisible().catch(() => false)) {
      await confirm.getByRole('button', { name: /advance|record|confirm/i }).click();
    }
    await expect(page.getByText(/Advanced/).first()).toBeVisible();
  });
});
