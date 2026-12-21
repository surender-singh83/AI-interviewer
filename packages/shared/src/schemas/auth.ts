import { z } from 'zod';

// F04 — authentication, current user and team management contracts.

export const USER_ROLES = ['ADMIN', 'RECRUITER', 'VIEWER'] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

export const USER_STATUSES = ['ACTIVE', 'DEACTIVATED'] as const;
export const userStatusSchema = z.enum(USER_STATUSES);
export type UserStatus = z.infer<typeof userStatusSchema>;

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** Trimmed and lowercased, so lookups and uniqueness are case-insensitive. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .pipe(z.email({ error: 'Enter a valid email address' }));

/** For choosing a new password. Login accepts any non-empty string (see loginRequestSchema). */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`);

export const personNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter your name')
  .max(100, 'Use at most 100 characters');

/** Opaque token from an email link (reset / invite). */
export const emailTokenSchema = z.string().trim().min(20, 'Invalid link').max(200, 'Invalid link');

export const signupRequestSchema = z.object({
  orgName: z
    .string()
    .trim()
    .min(2, 'Enter your company name')
    .max(100, 'Use at most 100 characters'),
  name: personNameSchema,
  email: emailSchema,
  password: newPasswordSchema,
});
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const forgotPasswordRequestSchema = z.object({ email: emailSchema });
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const resetPasswordRequestSchema = z.object({
  token: emailTokenSchema,
  password: newPasswordSchema,
});
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const acceptInviteRequestSchema = z.object({
  token: emailTokenSchema,
  name: personNameSchema,
  password: newPasswordSchema,
});
export type AcceptInviteRequest = z.infer<typeof acceptInviteRequestSchema>;

export const authUserSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  name: z.string(),
  role: userRoleSchema,
  status: userStatusSchema,
  lastLoginAt: z.iso.datetime().nullable(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const organizationSchema = z.object({ id: z.uuid(), name: z.string() });
export type Organization = z.infer<typeof organizationSchema>;

/** `GET /auth/me`, and the body of signup / login / accept-invite. */
export const sessionResponseSchema = z.object({
  user: authUserSchema,
  org: organizationSchema,
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

// --- Team management (ADMIN) ---

export const orgUserSchema = authUserSchema.extend({ createdAt: z.iso.datetime() });
export type OrgUser = z.infer<typeof orgUserSchema>;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const updateOrgUserRequestSchema = z
  .object({ role: userRoleSchema.optional(), status: userStatusSchema.optional() })
  .refine((v) => v.role !== undefined || v.status !== undefined, {
    error: 'Provide a role or a status',
  });
export type UpdateOrgUserRequest = z.infer<typeof updateOrgUserRequestSchema>;

export const idParamSchema = z.object({ id: z.uuid({ error: 'Invalid id' }) });

export const createInviteRequestSchema = z.object({ email: emailSchema, role: userRoleSchema });
export type CreateInviteRequest = z.infer<typeof createInviteRequestSchema>;

export const inviteSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  role: userRoleSchema,
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  invitedBy: z.string().nullable(),
});
export type Invite = z.infer<typeof inviteSchema>;

export const inviteListResponseSchema = z.object({ data: z.array(inviteSchema) });
export type InviteListResponse = z.infer<typeof inviteListResponseSchema>;
