import { API_V1_PREFIX } from '@aiinterviewer/shared';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';

import {
  forgotPasswordRequestSchema,
  loginRequestSchema,
  resetPasswordRequestSchema,
  sessionResponseSchema,
  signupRequestSchema,
} from './auth.schemas';

/** Shared with other modules' docs (Zod meta ids must be defined once). */
export const sessionDoc = sessionResponseSchema.meta({ id: 'Session' });
const session = sessionDoc;
const signup = signupRequestSchema.meta({ id: 'SignupRequest' });
const login = loginRequestSchema.meta({ id: 'LoginRequest' });
const forgot = forgotPasswordRequestSchema.meta({ id: 'ForgotPasswordRequest' });
const reset = resetPasswordRequestSchema.meta({ id: 'ResetPasswordRequest' });

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const sessionSet = {
  description:
    'Signed in. Sets httpOnly cookies: `aii_access` (JWT), `aii_refresh` (path /api/v1/auth) and `aii_session` (hint).',
  ...json(session),
};

export function registerAuthOpenApi(registry: OpenAPIRegistry): void {
  const path = (p: string) => `${API_V1_PREFIX}/auth${p}`;
  const tags = ['Auth'];

  registry.registerPath({
    method: 'post',
    path: path('/signup'),
    tags,
    summary: 'Create an organisation and its first admin, and sign in',
    request: { body: json(signup) },
    responses: {
      201: sessionSet,
      400: errorResponse('Validation failed'),
      409: errorResponse('Email already registered'),
      429: errorResponse('Rate limited'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: path('/login'),
    tags,
    summary: 'Sign in with email and password',
    request: { body: json(login) },
    responses: {
      200: sessionSet,
      401: errorResponse('Invalid email or password (generic)'),
      429: errorResponse('Too many failed attempts'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: path('/refresh'),
    tags,
    summary: 'Rotate the refresh token (cookie) and issue a new access token',
    responses: {
      204: { description: 'New cookies set' },
      401: errorResponse('Missing, expired, revoked or reused refresh token'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: path('/logout'),
    tags,
    summary: 'Revoke the session and clear cookies (idempotent)',
    responses: { 204: { description: 'Signed out' } },
  });
  registry.registerPath({
    method: 'get',
    path: path('/me'),
    tags,
    summary: 'Current user and organisation',
    responses: {
      200: { description: 'Current session', ...json(session) },
      401: errorResponse('Not signed in'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: path('/forgot-password'),
    tags,
    summary: 'Email a password reset link (same response whether or not the email exists)',
    request: { body: json(forgot) },
    responses: { 204: { description: 'Accepted' }, 429: errorResponse('Rate limited') },
  });
  registry.registerPath({
    method: 'post',
    path: path('/reset-password'),
    tags,
    summary: 'Set a new password with a single-use reset token; signs out all sessions',
    request: { body: json(reset) },
    responses: {
      204: { description: 'Password changed' },
      400: errorResponse('Invalid or expired link, or weak password'),
    },
  });
}
