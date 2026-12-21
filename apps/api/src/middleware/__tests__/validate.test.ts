import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createMiddlewareTestApp } from '../../test/helpers';
import { validate } from '../validate';

const body = z.object({ name: z.string().trim().min(2), age: z.number().int().min(18) });
const query = z.object({ page: z.coerce.number().int().positive().default(1) });
const params = z.object({ id: z.uuid() });

const app = createMiddlewareTestApp((a) => {
  a.post('/people/:id', validate({ body, query, params }), (req, res) => {
    res.json({ body: req.body, query: req.query, params: req.params });
  });
});

const ID = '0b7f8f5e-3c1a-4c55-9a51-2f1d6f0e9b11';

describe('validate', () => {
  it('passes parsed (coerced, trimmed, defaulted) values to the handler', async () => {
    const res = await request(app).post(`/people/${ID}`).send({ name: '  Jane  ', age: 30 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      body: { name: 'Jane', age: 30 },
      query: { page: 1 },
      params: { id: ID },
    });
  });

  it('coerces query strings', async () => {
    const res = await request(app).post(`/people/${ID}?page=3`).send({ name: 'Jane', age: 30 });
    expect(res.body.query).toEqual({ page: 3 });
  });

  it('returns 400 with field-level details for every invalid location', async () => {
    const res = await request(app).post('/people/not-a-uuid?page=-1').send({ name: 'J' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const fields = res.body.error.details.map(
      (d: { location: string; path: string }) => `${d.location}.${d.path}`,
    );
    expect(fields).toEqual(['params.id', 'query.page', 'body.name', 'body.age']);
    for (const detail of res.body.error.details) {
      expect(detail).toEqual({
        location: expect.any(String),
        path: expect.any(String),
        message: expect.any(String),
        code: expect.any(String),
      });
    }
  });

  it('treats a missing body as an empty object', async () => {
    const res = await request(app).post(`/people/${ID}`);
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(['name', 'age']);
  });
});
