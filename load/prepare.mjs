// F13-S10 — prepares N invited candidates for the k6 smoke load test, through the real API and the
// demo AI: one fresh organisation, an open job with an approved plan, N candidates invited. Invite
// links are read from Mailpit and written to load/.tokens.json (gitignored). Demo data only.
// Usage: node load/prepare.mjs [count=50]   (API on API_URL, Mailpit on MAILPIT_URL)
import { writeFileSync } from 'node:fs';

const API = `${process.env.API_URL ?? 'http://localhost:4000'}/api/v1`;
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const COUNT = Number(process.argv[2] ?? 50);
const stamp = Date.now();
const cookies = {};
const cookieHeader = () =>
  Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: cookieHeader() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    cookies[pair.slice(0, i)] = pair.slice(i + 1);
  }
  const text = await res.text();
  const json = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${json?.error?.code ?? ''}`);
  return json;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await call('POST', '/auth/signup', {
  orgName: `Load Test ${stamp}`,
  name: 'Load Recruiter',
  email: `load.recruiter.${stamp}@example.com`,
  password: 'Demo-Passw0rd!2026',
});
const job = await call('POST', '/jobs', {
  title: 'Backend Engineer (load test)',
  employmentType: 'FULL_TIME',
  seniority: 'SENIOR',
  descriptionText:
    'Build and run Node.js services backed by PostgreSQL. Design APIs and tune queries.',
  skills: [
    { name: 'PostgreSQL', category: 'TECHNICAL', weight: 3, mustHave: true },
    { name: 'Node.js', category: 'TECHNICAL', weight: 3 },
  ],
  settings: { durationMinutes: 20, maxQuestions: 3 },
});
await call('POST', `/jobs/${job.id}/status`, { status: 'OPEN' });
const gen = await call('POST', `/jobs/${job.id}/templates/generate`, {});
let status;
for (let i = 0; i < 60; i += 1) {
  status = (await call('GET', `/templates/${gen.id}/status`)).status;
  if (status !== 'GENERATING') break;
  await sleep(1000);
}
if (status !== 'DRAFT') throw new Error(`template status ${status}`);
await call('POST', `/templates/${gen.id}/approve`, { acknowledgeComplianceFlags: true });

const emails = [];
for (let i = 0; i < COUNT; i += 1) {
  const email = `load.candidate.${stamp}.${i}@example.com`;
  const app = await call('POST', `/jobs/${job.id}/applications`, {
    candidate: { firstName: 'Load', lastName: `Candidate ${i}`, email },
  });
  await call('POST', `/applications/${app.application.id}/invite`);
  emails.push(email);
}

const tokens = [];
for (const email of emails) {
  let token;
  for (let i = 0; i < 40 && !token; i += 1) {
    const list = await (
      await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    ).json();
    const id = list.messages?.[0]?.ID;
    if (id) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json();
      token = /\/interview\/([A-Za-z0-9_-]+)/.exec(msg.Text ?? msg.HTML ?? '')?.[1];
    }
    if (!token) await sleep(250);
  }
  if (!token) throw new Error('invite email not found');
  tokens.push(token);
}
writeFileSync(new URL('./.tokens.json', import.meta.url), JSON.stringify(tokens));
// eslint-disable-next-line no-console -- CLI script output
console.log(`prepared ${tokens.length} invited candidates`);
