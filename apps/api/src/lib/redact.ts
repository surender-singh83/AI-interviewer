// F12-S3 — personal data never reaches the logs. Applied to every log record (pino
// `formatters.log`) and every log message, on top of pino's header redaction.

export const REDACTED = '[REDACTED]';

/** Field names whose values are personal data or secrets, wherever they appear (case-insensitive). */
const PII_KEYS = new Set(
  [
    'email',
    'phone',
    'firstName',
    'lastName',
    'fullName',
    'candidateName',
    'resume',
    'resumeText',
    'transcript',
    'content',
    'answer',
    'messages',
    'prompt',
    'system',
    'note',
    'body',
    'summary',
    'rationale',
    'evidence',
    'quote',
    'strengths',
    'concerns',
    'password',
    'newPassword',
    'currentPassword',
    'token',
    'accessToken',
    'refreshToken',
    'authorization',
    'cookie',
    'set-cookie',
  ].map((k) => k.toLowerCase()),
);

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** International-format phone numbers (+ and 7+ digits). Plain digit runs are left alone (ids, times). */
const PHONE = /\+\d[\d\s().-]{6,}\d/g;

export function redactString(value: string): string {
  return value.replace(EMAIL, '[EMAIL]').replace(PHONE, '[PHONE]');
}

const MAX_DEPTH = 8;

/** Deep copy with PII keys masked and emails / phone numbers removed from every string. */
export function redactPii(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[Truncated]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => redactPii(v, depth + 1, seen));
  if (value instanceof Date) return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] =
      PII_KEYS.has(key.toLowerCase()) && v !== null && v !== undefined
        ? REDACTED
        : redactPii(v, depth + 1, seen);
  }
  return out;
}
