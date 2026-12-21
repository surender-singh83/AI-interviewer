import { createServer, type Server } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { createSmtpMailer, mailErrorInfo } from '../mailer';

/** A tiny fake SMTP server: enough of the protocol for nodemailer to deliver one message. */
function fakeSmtp(): Promise<{ server: Server; port: number; received: string[] }> {
  const received: string[] = [];
  const server = createServer((socket) => {
    let inData = false;
    let buffer = '';
    socket.write('220 fake ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      let idx: number;
      while ((idx = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            socket.write('250 queued\r\n');
          } else received.push(line);
        } else if (/^(EHLO|HELO)/i.test(line)) socket.write('250 fake\r\n');
        else if (/^DATA/i.test(line)) {
          inData = true;
          socket.write('354 go\r\n');
        } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        port: typeof address === 'object' && address ? address.port : 0,
        received,
      });
    });
  });
}

let server: Server | undefined;
afterEach(() => {
  server?.close();
});

describe('createSmtpMailer', () => {
  it('delivers to "localhost" without depending on network DNS', async () => {
    const smtp = await fakeSmtp();
    server = smtp.server;
    const mailer = createSmtpMailer({
      smtpHost: 'localhost',
      smtpPort: smtp.port,
      smtpSecure: false,
      from: 'AI Interviewer <no-reply@example.com>',
    });

    await mailer.send({ to: 'jane.doe@example.com', subject: 'Hello', text: 'Body text' });
    mailer.close();

    expect(smtp.received.join('\n')).toContain('Subject: Hello');
    expect(smtp.received.join('\n')).toContain('Body text');
  });
});

describe('mailErrorInfo', () => {
  it('keeps only the error name and machine code (messages may contain addresses)', () => {
    const err = Object.assign(new Error('Recipient <jane.doe@example.com> rejected'), {
      code: 'EENVELOPE',
    });
    const info = mailErrorInfo(err);
    expect(info).toEqual({ reason: 'Error', code: 'EENVELOPE' });
    expect(JSON.stringify(info)).not.toContain('example.com');
  });
});
