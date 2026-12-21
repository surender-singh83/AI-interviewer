import type { AppConfig } from '../../config';

import { createAnthropicProvider } from './llm.client';
import { createDemoLlmProvider } from './llm.demo';
import { createUnconfiguredLlmProvider } from './llm.fake';
import { createGithubModelsProvider } from './llm.github';
import type { LlmProvider } from './llm.types';

/**
 * The LLM backend LLM_PROVIDER selects. `missing` names the secret to set when the provider has
 * no credentials (AI features then fail with `not_configured`); `warning` is for the startup log.
 */
export function createConfiguredLlmProvider(llm: AppConfig['llm']): {
  provider: LlmProvider;
  missing?: string;
  warning?: string;
} {
  switch (llm.provider) {
    case 'demo':
      return {
        provider: createDemoLlmProvider({ delayMs: llm.demoDelayMs }),
        warning: 'LLM_PROVIDER=demo: AI features return canned demo answers, not real AI output',
      };
    case 'github': {
      const token = llm.github?.token;
      if (!token)
        return {
          provider: createUnconfiguredLlmProvider('GITHUB_MODELS_TOKEN'),
          missing: 'GITHUB_MODELS_TOKEN',
        };
      return {
        provider: createGithubModelsProvider({
          ...llm,
          token,
          baseUrl: llm.github?.baseUrl ?? 'https://models.github.ai/inference',
        }),
        warning:
          'LLM_PROVIDER=github: using GitHub Models, a development stand-in for the Claude API',
      };
    }
    case 'anthropic':
      if (!llm.apiKey)
        return {
          provider: createUnconfiguredLlmProvider('ANTHROPIC_API_KEY'),
          missing: 'ANTHROPIC_API_KEY',
        };
      return { provider: createAnthropicProvider({ ...llm, apiKey: llm.apiKey }) };
  }
}
