import { API_V1_PREFIX } from '@aiinterviewer/shared';

import { errorResponse, type OpenAPIRegistry } from '../../lib/openapi-common';
import { sessionDoc } from '../auth/auth.openapi';

import {
  acceptInviteRequestSchema,
  createInviteRequestSchema,
  idParamSchema,
  inviteListResponseSchema,
  inviteSchema,
  orgUserSchema,
  paginatedResponseSchema,
  paginationQuerySchema,
  updateOrgUserRequestSchema,
} from './org.schemas';

const orgUser = orgUserSchema.meta({ id: 'OrgUser' });
const orgUserList = paginatedResponseSchema(orgUser).meta({ id: 'OrgUserList' });
const updateUser = updateOrgUserRequestSchema.meta({ id: 'UpdateOrgUserRequest' });
const invite = inviteSchema.meta({ id: 'Invite' });
const inviteList = inviteListResponseSchema.meta({ id: 'InviteList' });
const createInvite = createInviteRequestSchema.meta({ id: 'CreateInviteRequest' });
const acceptInvite = acceptInviteRequestSchema.meta({ id: 'AcceptInviteRequest' });

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const adminOnly = {
  401: errorResponse('Not signed in'),
  403: errorResponse('Requires the ADMIN role'),
};

export function registerOrgOpenApi(registry: OpenAPIRegistry): void {
  const path = (p: string) => `${API_V1_PREFIX}/org${p}`;
  const tags = ['Team'];

  registry.registerPath({
    method: 'get',
    path: path('/users'),
    tags,
    summary: 'List users in your organisation (ADMIN)',
    request: { query: paginationQuerySchema },
    responses: { 200: { description: 'Users', ...json(orgUserList) }, ...adminOnly },
  });
  registry.registerPath({
    method: 'patch',
    path: path('/users/{id}'),
    tags,
    summary: 'Change a user’s role or deactivate/reactivate them (ADMIN, not yourself)',
    request: { params: idParamSchema, body: json(updateUser) },
    responses: {
      200: { description: 'Updated user', ...json(orgUser) },
      ...adminOnly,
      404: errorResponse('No such user in your organisation'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: path('/invites'),
    tags,
    summary: 'Pending invitations (ADMIN)',
    responses: { 200: { description: 'Invites', ...json(inviteList) }, ...adminOnly },
  });
  registry.registerPath({
    method: 'post',
    path: path('/invites'),
    tags,
    summary: 'Invite a teammate by email (ADMIN); replaces a pending invite for the same email',
    request: { body: json(createInvite) },
    responses: {
      201: { description: 'Invite created and emailed', ...json(invite) },
      ...adminOnly,
      409: errorResponse('Email already has an account'),
      503: errorResponse('Invite saved but the email could not be sent'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: path('/invites/{id}'),
    tags,
    summary: 'Revoke a pending invite (ADMIN)',
    request: { params: idParamSchema },
    responses: {
      204: { description: 'Revoked' },
      ...adminOnly,
      404: errorResponse('No such pending invite in your organisation'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: path('/invites/accept'),
    tags,
    summary: 'Accept an invitation: create the account and sign in (public; token from the email)',
    request: { body: json(acceptInvite) },
    responses: {
      201: { description: 'Account created; session cookies set', ...json(sessionDoc) },
      400: errorResponse('Invalid or expired invitation'),
      409: errorResponse('Email already has an account'),
    },
  });
}
