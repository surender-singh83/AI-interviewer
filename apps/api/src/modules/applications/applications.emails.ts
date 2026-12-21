import { emailLayout } from '../../lib/email-template';
import type { MailMessage } from '../../lib/mailer';

// Only what the candidate needs to take the interview; no other PII.

const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

export function interviewInviteEmail(
  to: string,
  input: {
    firstName: string;
    orgName: string;
    jobTitle: string;
    durationMinutes: number;
    link: string;
    expiresAt: Date;
  },
): MailMessage {
  const lines = [
    `Hi ${input.firstName},`,
    `${input.orgName} invited you to an interview for the ${input.jobTitle} role.`,
    `The interview is a text chat with an AI interviewer and takes about ${input.durationMinutes} minutes. Take it whenever suits you, somewhere quiet with a stable connection.`,
    'The AI only helps the hiring team: people at the company review your answers and make every decision.',
    `This personal link works once and expires on ${dateFormat.format(input.expiresAt)} (UTC). Please do not share it.`,
  ];
  return {
    to,
    subject: `Your interview for ${input.jobTitle} at ${input.orgName}`,
    text: `${lines.join('\n\n')}\n\nStart your interview: ${input.link}`,
    html: emailLayout(lines, { href: input.link, label: 'Start your interview' }),
  };
}
