import { describe, expect, it } from 'vitest';

import { createFileUrlSigner } from '../signed-url';

const SECRET = 'test-secret-test-secret-test-secret';
const claims = {
  fileId: '0b6f1f0e-1d7c-4a37-9a8a-1c9f3f3b2d11',
  orgId: '1c9f3f3b-2d11-4a37-9a8a-0b6f1f0e1d7c',
};

describe('file URL signer (F12-S6)', () => {
  it('round-trips claims until the link expires', () => {
    let now = 1_800_000_000_000;
    const signer = createFileUrlSigner(SECRET, () => now);
    const { token, expiresAt } = signer.sign(claims, 300);
    expect(expiresAt.getTime()).toBe(now + 300_000);
    expect(signer.verify(token)).toMatchObject(claims);
    now += 299_000;
    expect(signer.verify(token)).not.toBeNull();
    now += 1_000;
    expect(signer.verify(token)).toBeNull();
  });

  it('rejects tampering, other keys and junk', () => {
    const signer = createFileUrlSigner(SECRET);
    const { token } = signer.sign(claims, 300);
    const [payload, sig] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ f: claims.fileId, o: 'other-org', e: 9_999_999_999 }),
    ).toString('base64url');
    expect(signer.verify(`${forged}.${sig}`)).toBeNull();
    expect(createFileUrlSigner('another-secret-another-secret').verify(token)).toBeNull();
    for (const junk of ['', 'abc', `${payload}`, `${payload}.${sig}.x`, `${payload}.!!`]) {
      expect(signer.verify(junk)).toBeNull();
    }
  });
});
