import {
  API_V1_PREFIX,
  inviteListResponseSchema,
  inviteSchema,
  orgUserSchema,
  paginatedResponseSchema,
  type CreateInviteRequest,
  type PaginationQuery,
  type UpdateOrgUserRequest,
} from '@aiinterviewer/shared';

import { apiRequest, noContent } from './client';

const ORG = `${API_V1_PREFIX}/org`;
const orgUserListSchema = paginatedResponseSchema(orgUserSchema);

export function listOrgUsers(query: PaginationQuery, signal?: AbortSignal) {
  return apiRequest(`${ORG}/users`, { schema: orgUserListSchema, query, signal });
}

export function updateOrgUser(id: string, body: UpdateOrgUserRequest) {
  return apiRequest(`${ORG}/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
    schema: orgUserSchema,
  });
}

export function listInvites(signal?: AbortSignal) {
  return apiRequest(`${ORG}/invites`, { schema: inviteListResponseSchema, signal });
}

export function createInvite(body: CreateInviteRequest) {
  return apiRequest(`${ORG}/invites`, { method: 'POST', body, schema: inviteSchema });
}

export function revokeInvite(id: string) {
  return apiRequest(`${ORG}/invites/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    schema: noContent,
  });
}
