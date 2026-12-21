import type { Express } from 'express';
import request, { type Response } from 'supertest';

import { DEFAULT_PASSWORD } from './factories';

// Auth helpers for API tests (F13-S4).

/** A Supertest agent signed in as `email` (keeps cookies between requests, like a browser). */
export async function loginAgent(app: Express, email: string, password = DEFAULT_PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) {
    throw new Error(`loginAgent: expected 200, got ${res.status} ${JSON.stringify(res.body)}`);
  }
  return agent;
}

/** Raw `Set-Cookie` headers of a response. */
export function setCookies(res: Response): string[] {
  const header = res.headers['set-cookie'] as unknown;
  if (Array.isArray(header)) return header as string[];
  return typeof header === 'string' ? [header] : [];
}

/** The full `Set-Cookie` line for `name`, or undefined. */
export function setCookieLine(res: Response, name: string): string | undefined {
  return setCookies(res).find((c) => c.startsWith(`${name}=`));
}

/** The value set for cookie `name` (empty string when it is being cleared). */
export function cookieValue(res: Response, name: string): string | undefined {
  const line = setCookieLine(res, name);
  return line ? decodeURIComponent(line.slice(name.length + 1).split(';')[0] ?? '') : undefined;
}

/** A `Cookie` request header carrying just this cookie. */
export function cookieHeader(name: string, value: string): string {
  return `${name}=${encodeURIComponent(value)}`;
}
