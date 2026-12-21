import { describe, expect, it } from 'vitest';

import { testConfig } from '../../../test/helpers';
import { createConfiguredLlmProvider } from '../llm.providers';

const llm = (overrides: Partial<ReturnType<typeof testConfig>['llm']>) => ({
  ...testConfig().llm,
  ...overrides,
});
const request = {
  promptId: 'p',
  model: 'm',
  system: [],
  messages: [{ role: 'user' as const, content: 'Hi' }],
  maxTokens: 5,
};

describe('createConfiguredLlmProvider', () => {
  it('reports the missing secret of the selected provider; calls fail as not configured', async () => {
    const anthropic = createConfiguredLlmProvider(llm({ provider: 'anthropic' }));
    expect(anthropic.missing).toBe('ANTHROPIC_API_KEY');
    await expect(anthropic.provider.complete(request)).rejects.toMatchObject({
      kind: 'not_configured',
      message: expect.stringContaining('ANTHROPIC_API_KEY'),
    });

    const github = createConfiguredLlmProvider(
      llm({ provider: 'github', apiKey: 'unused', github: { baseUrl: 'http://127.0.0.1:9' } }),
    );
    expect(github.missing).toBe('GITHUB_MODELS_TOKEN');
    await expect(github.provider.complete(request)).rejects.toMatchObject({
      kind: 'not_configured',
      message: expect.stringContaining('GITHUB_MODELS_TOKEN'),
    });
  });

  it('builds the configured provider, with a startup warning for stand-ins', () => {
    expect(createConfiguredLlmProvider(llm({ provider: 'anthropic', apiKey: 'k' }))).toEqual({
      provider: expect.any(Object),
    });
    expect(
      createConfiguredLlmProvider(
        llm({ provider: 'github', github: { token: 't', baseUrl: 'http://127.0.0.1:9' } }),
      ),
    ).toEqual({ provider: expect.any(Object), warning: expect.stringContaining('GitHub Models') });
    expect(createConfiguredLlmProvider(llm({ provider: 'demo' })).warning).toMatch(/demo/);
  });
});
