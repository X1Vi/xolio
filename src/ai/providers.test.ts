import { describe, expect, it } from 'vitest';
import {
  OPENCODE_PROXY_PATH,
  PROVIDERS,
  createLanguageModel,
  getPreset,
  resolveBaseUrl,
  resolveModelName,
  resolveReasoningOffOptions,
} from './providers';
import { defaultConfig } from './settings';
import type { ProviderId } from './types';

const expectedProviders: Record<ProviderId, string> = {
  openai: 'openai.responses',
  anthropic: 'anthropic.messages',
  google: 'google.generative-ai',
  deepseek: 'deepseek.chat',
  opencode: 'opencode.chat',
  openrouter: 'openrouter.chat',
  groq: 'groq.chat',
  xai: 'xai.chat',
  mistral: 'mistral.chat',
  ollama: 'ollama.chat',
  custom: 'custom.chat',
};

describe('AI provider adapters', () => {
  it.each(PROVIDERS.map((preset) => [preset.id, preset.defaultModel] as const))(
    'constructs the %s adapter with its configured model',
    async (providerId, defaultModel) => {
      const custom = providerId === 'custom';
      const config = {
        ...defaultConfig(),
        providerId,
        apiKey: 'test-key',
        ...(custom ? { model: 'test-model', baseUrl: 'https://example.com/v1' } : {}),
      };
      const model = await createLanguageModel(config);
      const adapter = model as unknown as { readonly provider: string; readonly modelId: string };

      expect(adapter.provider).toBe(expectedProviders[providerId]);
      expect(adapter.modelId).toBe(custom ? 'test-model' : defaultModel);
    },
  );

  it('keeps every hosted compatible provider on the expected HTTPS API base', () => {
    for (const providerId of ['deepseek', 'openrouter', 'groq', 'xai', 'mistral'] as const) {
      const config = { ...defaultConfig(), providerId };
      expect(resolveBaseUrl(config)).toMatch(/^https:\/\//);
      expect(resolveModelName(config)).toBe(getPreset(providerId).defaultModel);
    }
  });

  it('routes OpenCode through this origin’s proxy with only a key configured', () => {
    const config = { ...defaultConfig(), providerId: 'opencode' as const, apiKey: 'oc_sk_test' };
    expect(resolveBaseUrl(config)).toBe(`${window.location.origin}${OPENCODE_PROXY_PATH}`);
    expect(resolveBaseUrl({ ...config, baseUrl: 'https://gateway.example.com/v1' })).toBe(
      'https://gateway.example.com/v1',
    );
    expect(resolveModelName(config)).toBe('deepseek-v4.1-flash');
  });

  it('lets an explicit OpenCode base URL override the proxy', async () => {
    const config = {
      ...defaultConfig(),
      providerId: 'opencode' as const,
      apiKey: 'oc_sk_test',
      baseUrl: 'https://gateway.example.com/v1',
    };
    const model = await createLanguageModel(config);
    const adapter = model as unknown as { readonly provider: string; readonly modelId: string };
    expect(adapter.provider).toBe('opencode.chat');
    expect(adapter.modelId).toBe('deepseek-v4.1-flash');
  });

  it('turns off default DeepSeek reasoning for OpenCode DeepSeek models', () => {
    const config = {
      ...defaultConfig(),
      providerId: 'opencode' as const,
      apiKey: 'oc_sk_test',
      model: 'deepseek-v4.1-flash',
    };
    expect(resolveReasoningOffOptions(config)).toEqual({
      opencode: { thinking: { type: 'disabled' } },
    });
    expect(resolveReasoningOffOptions({ ...config, model: 'glm-5.3' })).toBeUndefined();
  });

  it('offers paid OpenCode chat-completions models as suggestions', () => {
    const preset = getPreset('opencode');
    expect(preset.label).toBe('OpenCode');
    expect(preset.requiresApiKey).toBe(true);
    expect(preset.requiresBaseUrl).toBe(false);
    expect(preset.apiKeyHint).toBe('oc_sk_…');
    expect(preset.suggestedModels).toContain(preset.defaultModel);
    expect(preset.suggestedModels).not.toContain('deepseek-v4.1-flash-free');
  });
});
