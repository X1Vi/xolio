import { beforeEach, describe, expect, it } from 'vitest';
import { defaultConfig, loadStoredConfig, saveStoredConfig, validateConfig } from './settings';

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('config storage', () => {
  it('persists non-secret preferences without writing the API key to localStorage', () => {
    expect(defaultConfig().remember).toBe(false);
    const config = {
      ...defaultConfig(),
      providerId: 'deepseek' as const,
      model: 'deepseek-flash',
      apiKey: 'test-credential',
    };
    saveStoredConfig(config);
    const raw = window.localStorage.getItem('reader-ai-config');
    expect(raw).not.toBeNull();
    expect(raw).not.toContain('test-credential');
    expect(loadStoredConfig()).toEqual({ ...config, apiKey: '' });
  });

  it('strips legacy plaintext and session keys during load', () => {
    window.localStorage.setItem('reader-ai-config', JSON.stringify({
      providerId: 'openai',
      model: 'gpt-4o-mini',
      apiKey: 'legacy-secret',
      baseUrl: '',
      remember: true,
    }));
    window.sessionStorage.setItem('reader-ai-session-key', 'legacy-session-secret');
    const loaded = loadStoredConfig();
    expect(loaded?.providerId).toBe('openai');
    expect(loaded?.model).toBe('gpt-4o-mini');
    expect(loaded?.apiKey).toBe('');
    expect(window.localStorage.getItem('reader-ai-config')).not.toContain('legacy-secret');
    expect(window.sessionStorage.getItem('reader-ai-session-key')).toBeNull();
  });

  it('persists preferences even when remember is off', () => {
    const config = { ...defaultConfig(), model: 'gpt-4o-mini', apiKey: 'sk-test', remember: false };
    saveStoredConfig(config);
    expect(loadStoredConfig()).toEqual({ ...config, apiKey: '' });
  });

  it('ignores corrupt data', () => {
    window.localStorage.setItem('reader-ai-config', '{not json');
    expect(loadStoredConfig()).toBeNull();
  });

  it('rejects unknown providers', () => {
    window.localStorage.setItem('reader-ai-config', JSON.stringify({ providerId: 'nope' }));
    expect(loadStoredConfig()).toBeNull();
  });
});

describe('validateConfig', () => {
  it.each([
    'http://example.com/v1', 'javascript:alert(1)', '//example.com/v1',
    ['https://', 'user:password@', 'example.com/v1'].join(''), 'https://example.com/v1?key=secret',
    'https://example.com/v1#secret', 'http://localhost.example.com/v1',
  ])('rejects an unsafe endpoint: %s', (baseUrl) => {
    expect(validateConfig({ ...defaultConfig(), providerId: 'custom', model: 'test', baseUrl })).not.toBeNull();
  });

  it.each(['https://example.com/v1', 'http://localhost:1234/v1', 'http://127.0.0.1:1234/v1', 'http://[::1]:1234/v1'])(
    'accepts secure remote and loopback endpoints: %s', (baseUrl) => {
      expect(validateConfig({ ...defaultConfig(), providerId: 'custom', model: 'test', baseUrl })).toBeNull();
    },
  );
  it('requires an API key for hosted providers', () => {
    expect(validateConfig({ ...defaultConfig(), providerId: 'anthropic' })).toMatch(/API key/);
  });

  it('requires an API key for DeepSeek', () => {
    expect(validateConfig({ ...defaultConfig(), providerId: 'deepseek' })).toMatch(/API key/);
  });

  it('accepts DeepSeek once a key is present, since it has a default base URL', () => {
    const config = { ...defaultConfig(), providerId: 'deepseek' as const, apiKey: 'sk-test' };
    expect(validateConfig(config)).toBeNull();
  });

  it('accepts OpenCode with just an oc_sk key', () => {
    expect(validateConfig({ ...defaultConfig(), providerId: 'opencode' })).toMatch(/API key/);
    expect(
      validateConfig({ ...defaultConfig(), providerId: 'opencode', apiKey: 'oc_sk_test' }),
    ).toBeNull();
  });

  it('does not require a key for Ollama', () => {
    expect(validateConfig({ ...defaultConfig(), providerId: 'ollama' })).toBeNull();
  });

  it('requires a base URL for custom endpoints', () => {
    expect(validateConfig({ ...defaultConfig(), providerId: 'custom' })).toMatch(/base URL/i);
  });

  it('requires a model name for custom endpoints once the URL is set', () => {
    const config = {
      ...defaultConfig(),
      providerId: 'custom' as const,
      baseUrl: 'http://localhost:1234/v1',
    };
    expect(validateConfig(config)).toMatch(/model name/i);
  });
});
