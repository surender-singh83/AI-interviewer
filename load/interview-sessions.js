/* global __ENV, open -- k6 runtime globals */
// F13-S10 — k6 smoke load test: N candidates take a full interview at the same time (demo AI).
// Each virtual user: open the invite, consent, start, read the first question (SSE), then answer
// and read each reply until the interview completes. Run with load/run.sh (see load/README.md).
import { check, fail } from 'k6';
import http from 'k6/http';
import { Trend } from 'k6/metrics';
import exec from 'k6/execution';

const API = `${__ENV.API_URL || 'http://host.docker.internal:4000'}/api/v1`;
const tokens = JSON.parse(open('./.tokens.json'));
const replyTime = new Trend('interviewer_reply_ms', true);
const ANSWER =
  'I ran EXPLAIN ANALYZE on the slow report, found a sequential scan on invoices and added a composite index on account and issue date. It went from forty seconds to 300 ms.';

export const options = {
  scenarios: {
    interviews: {
      executor: 'per-vu-iterations',
      vus: tokens.length,
      iterations: 1,
      maxDuration: '10m',
    },
  },
  thresholds: {
    // Targets from the 2026-12-16 baseline (load/README.md): one dev-mode API process, demo AI
    // with no simulated latency, 50 interviews starting at the same instant.
    'http_req_failed{type:api}': ['rate<0.01'],
    checks: ['rate>0.99'],
    'http_req_duration{name:invite}': ['p(95)<1000'],
    'http_req_duration{name:consent}': ['p(95)<1000'],
    'http_req_duration{name:start}': ['p(95)<2500'],
    'http_req_duration{name:answer}': ['p(95)<2000'],
    interviewer_reply_ms: ['p(95)<3000'],
  },
};

function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
    ((Math.random() * 16) | 0).toString(16),
  );
}

/** Reads one SSE reply (`data:` chunks, then `{ type: "done", state }`); returns the state. */
function readReply(headers) {
  const res = http.get(`${API}/session/stream`, {
    headers,
    tags: { type: 'stream' },
    timeout: '60s',
  });
  replyTime.add(res.timings.duration);
  const events = (res.body || '')
    .split('\n\n')
    .filter((e) => e.startsWith('data: '))
    .map((e) => JSON.parse(e.slice(6)));
  const done = events.find((e) => e.type === 'done');
  check(res, { 'reply streamed': (r) => r.status === 200 && Boolean(done) });
  return done ? done.state : null;
}

export default function () {
  const token = tokens[exec.vu.idInTest - 1];
  const api = (name) => ({ tags: { type: 'api', name } });
  const json = { 'content-type': 'application/json' };

  const invite = http.get(`${API}/public/invites/${token}`, api('invite'));
  if (!check(invite, { 'invite valid': (r) => r.status === 200 && r.json('state') === 'VALID' }))
    fail('invite');
  const consent = http.post(
    `${API}/public/invites/${token}/consent`,
    JSON.stringify({ consentVersion: invite.json('consentVersion'), accepted: true }),
    { headers: json, ...api('consent') },
  );
  if (!check(consent, { 'consent recorded': (r) => r.status === 200 || r.status === 201 }))
    fail('consent');

  const headers = { ...json, 'x-interview-connection': uuid() };
  const start = http.post(`${API}/session/start`, JSON.stringify({}), { headers, ...api('start') });
  if (!check(start, { 'session started': (r) => r.status === 200 })) fail('start');

  let state = readReply(headers);
  for (let i = 0; i < 12 && state && state.status === 'ACTIVE'; i += 1) {
    const sent = http.post(`${API}/session/messages`, JSON.stringify({ content: ANSWER }), {
      headers,
      ...api('answer'),
    });
    check(sent, { 'answer accepted': (r) => r.status === 201 });
    state = readReply(headers);
  }
  check(state, { 'interview completed': (s) => s !== null && s.status === 'COMPLETED' });
}
