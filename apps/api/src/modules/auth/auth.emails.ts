import type { UserRole } from '@aiinterviewer/shared';

import { emailLayout as layout } from '../../lib/email-template';
import type { MailMessage } from '../../lib/mailer';

// Only what the recipient needs; no other PII.

export function passwordResetEmail(to: string, link: string, ttlMinutes: number): MailMessage {
  const lines = [
    'We received a request to reset your AI Interviewer password.',
    `This link works once and expires in ${ttlMinutes} minutes. If you did not ask for it, you can ignore this email.`,
  ];
  return {
    to,
    subject: 'Reset your AI Interviewer password',
    text: `${lines[0]}\n\n${link}\n\n${lines[1]}`,
    html: layout(lines, { href: link, label: 'Reset password' }),
  };
}

const ROLE_LABEL: Record<UserRole, string> = {
  ADMIN: 'an admin',
  RECRUITER: 'a recruiter',
  VIEWER: 'a viewer',
};

export function inviteEmail(
  to: string,
  input: { orgName: string; inviterName: string; role: UserRole; link: string; ttlDays: number },
): MailMessage {
  const lines = [
    `${input.inviterName} invited you to join ${input.orgName} on AI Interviewer as ${ROLE_LABEL[input.role]}.`,
    `The invitation expires in ${input.ttlDays} days.`,
  ];
  return {
    to,
    subject: `You're invited to join ${input.orgName} on AI Interviewer`,
    text: `${lines[0]}\n\nAccept the invitation: ${input.link}\n\n${lines[1]}`,
    html: layout(lines, { href: input.link, label: 'Accept invitation' }),
  };
}
