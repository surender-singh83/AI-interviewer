import {
  API_V1_PREFIX,
  sessionResponseSchema,
  type AcceptInviteRequest,
  type ForgotPasswordRequest,
  type LoginRequest,
  type ResetPasswordRequest,
  type SignupRequest,
} from '@aiinterviewer/shared';

import { apiRequest, noContent } from './client';

const AUTH = `${API_V1_PREFIX}/auth`;

// For these calls a 401 is the answer itself (e.g. wrong password), never a reason to refresh.
const asAuthCall = { skipAuthRefresh: true } as const;

export function signup(body: SignupRequest) {
  return apiRequest(`${AUTH}/signup`, {
    method: 'POST',
    body,
    schema: sessionResponseSchema,
    ...asAuthCall,
  });
}

export function login(body: LoginRequest) {
  return apiRequest(`${AUTH}/login`, {
    method: 'POST',
    body,
    schema: sessionResponseSchema,
    ...asAuthCall,
  });
}

export function logout() {
  return apiRequest(`${AUTH}/logout`, { method: 'POST', schema: noContent, ...asAuthCall });
}

/** Current user + org. Refreshes the session transparently if the access token expired. */
export function getMe(signal?: AbortSignal) {
  return apiRequest(`${AUTH}/me`, { schema: sessionResponseSchema, signal });
}

export function forgotPassword(body: ForgotPasswordRequest) {
  return apiRequest(`${AUTH}/forgot-password`, {
    method: 'POST',
    body,
    schema: noContent,
    ...asAuthCall,
  });
}

export function resetPassword(body: ResetPasswordRequest) {
  return apiRequest(`${AUTH}/reset-password`, {
    method: 'POST',
    body,
    schema: noContent,
    ...asAuthCall,
  });
}

export function acceptInvite(body: AcceptInviteRequest) {
  return apiRequest(`${API_V1_PREFIX}/org/invites/accept`, {
    method: 'POST',
    body,
    schema: sessionResponseSchema,
    ...asAuthCall,
  });
}
