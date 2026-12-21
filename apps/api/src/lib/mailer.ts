import nodemailer from 'nodemailer';

import type { AppConfig } from '../config';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Outgoing email. SMTP locally (Mailpit) and until the cloud email provider is chosen (F04 §8). */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
  close(): void;
}

/**
 * nodemailer resolves hostnames with its own DNS queries (not the OS resolver / hosts file), and
 * a network DNS server may not answer for "localhost" at all (seen on Windows: the send hangs
 * until "DNS lookup for localhost timed out"). Loopback needs no DNS, so connect to the IP.
 */
function smtpHost(host: string): string {
  return host.toLowerCase() === 'localhost' ? '127.0.0.1' : host;
}

export function createSmtpMailer(config: AppConfig['email']): Mailer {
  const transport = nodemailer.createTransport({
    host: smtpHost(config.smtpHost),
    port: config.smtpPort,
    // Certificates are checked against the configured name, not the substituted IP.
    tls: { servername: config.smtpHost },
    secure: config.smtpSecure,
    auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPass } : undefined,
    // nodemailer defaults (2 min connect, 10 min idle) would hold API requests far too long.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

  return {
    async send(message) {
      await transport.sendMail({ from: config.from, ...message });
    },
    close() {
      transport.close();
    },
  };
}

/**
 * Log-safe summary of a send failure. nodemailer messages can contain recipient addresses (PII),
 * so only the error name and its machine code (e.g. ETIMEDOUT, EENVELOPE) are kept.
 */
export function mailErrorInfo(err: unknown): { reason: string; code?: string } {
  const code = (err as { code?: unknown } | null)?.code;
  return {
    reason: err instanceof Error ? err.name : 'unknown',
    ...(typeof code === 'string' ? { code } : {}),
  };
}

/** In-memory mailer for tests: inspect `sent` instead of talking to SMTP. */
export function createMemoryMailer(): Mailer & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    sent,
    async send(message) {
      sent.push(message);
    },
    close() {},
  };
}
