import { describe, expect, it } from 'vitest';

import { parsePublicEnv } from '../env';

describe('parsePublicEnv', () => {
  it('accepts an http(s) API URL', () => {
    expect(parsePublicEnv({ NEXT_PUBLIC_API_URL: 'https://api.example.com' })).toEqual({
      NEXT_PUBLIC_API_URL: 'https://api.example.com',
    });
  });

  it('fails when NEXT_PUBLIC_API_URL is missing', () => {
    expect(() => parsePublicEnv({ NEXT_PUBLIC_API_URL: undefined })).toThrow(/NEXT_PUBLIC_API_URL/);
  });

  it.each(['not-a-url', 'ftp://api.example.com'])('rejects %s', (value) => {
    expect(() => parsePublicEnv({ NEXT_PUBLIC_API_URL: value })).toThrow(/http\(s\) base URL/);
  });
});
