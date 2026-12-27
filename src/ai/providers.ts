import type { LanguageModel, ToolSet, streamText } from 'ai';
import type { MetadataExtractor } from '@ai-sdk/openai-compatible';
import type { AiConfig, ProviderId } from './types';

type StreamTextProviderOptions = NonNullable<Parameters<typeof streamText>[0]['providerOptions']>;

export interface ProviderPreset {
  readonly id: ProviderId;
  readonly label: string;
  readonly defaultModel: string;
  readonly suggestedModels: readonly string[];
  readonly requiresApiKey: boolean;
  readonly requiresBaseUrl: boolean;
  readonly baseUrlEditable: boolean;
  readonly defaultBaseUrl: string;
  readonly apiKeyHint: string;
  readonly corsNote?: string;
}

/**
 * OpenCode's inference gateway serves an OpenAI-compatible Chat Completions API,
 * but it does not send CORS headers for browser POST requests. Xolio therefore
 * talks to its own same-origin proxy route, which forwards the request (and the
 * user's key) upstream. See `context/server/opencodeProxy.ts`.
 */
export const OPENCODE_PROXY_PATH = '/api/ai/opencode/openai/v1';
export const OPENCODE_INFERENCE_BASE = 'https://opencode.ai/inference/openai/v1';

export const PROVIDERS: readonly ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'o4-mini'],
    requiresApiKey: true,
    requiresBaseUrl: false,
    baseUrlEditable: false,
    defaultBaseUrl: '',
    apiKeyHint: 'sk-…',
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    defaultModel: 'claude-sonnet-4-5',
    suggestedModels: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-1'],
    requiresApiKey: true,
    requiresBaseUrl: false,
    baseUrlEditable: false,
    defaultBaseUrl: '',
    apiKeyHint: 'sk-ant-…',
  },
  {
    id: 'google',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    requiresApiKey: true,
    requiresBaseUrl: false,
    baseUrlEditable: false,
    defaultBaseUrl: '',
    apiKeyHint: 'AIza…',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultModel: 'deepseek-flash',
    suggestedModels: ['deepseek-flash', 'deepseek-v4-pro'],
    requiresApiKey: true,
    requiresBaseUrl: false,
    baseUrlEditable: true,
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    apiKeyHint: 'sk-…',
    corsNote:
      'DeepSeek may allow direct browser requests depending on your network; if requests fail with a network error, enter a proxy or gateway base URL, or use OpenRouter with a DeepSeek model instead.',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    defaultModel: 'deepseek-v4.1-flash',
    suggestedModels: [
      'deepseek-v4.1-flash',
      'glm-5.3',
      'glm-5.3-flash',
      'deepseek-v4-pro',
      'kimi-k3',
      'minimax-m3',
      'qwen3.8-max',
    ],
    requiresApiKey: true,
    requiresBaseUrl: false,
    baseUrlEditable: true,
    defaultBaseUrl: OPENCODE_PROXY_PATH,
    apiKeyHint: 'oc_sk_…',
    corsNote:
      'OpenCode requests go through this app’s same-origin proxy (/api/ai/opencode) because OpenCode’s inference API does not accept direct browser requests. Your key is forwarded with each request and never stored on the server. Leave Base URL blank unless you use your own gateway.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultModel: 'openai/gpt-4o-mini',
    suggestedModels: [
      'openai/gpt-4o-mini',
      'anthropic/claude-sonnet-4.5',
      'google/gemini-2.5-flash',
      'meta-llama/llama-3.3-70b-instruct',
    ],
    requiresApiKey: true,
    requiresBaseUrl: false,
    baseUrlEditable: false,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    apiKeyHint: 'sk-or-…',
  },
  {
    id: 'groq',
    label: 'Groq',
    defaultModel: 'openai/gpt-oss-20b',
    suggestedModels: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'],
    requiresApiKey: true,
    requiresBaseUrl: false,
    baseUrlEditable: false,
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    apiKeyHint: 'gsk_…',
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    defaultModel: 'grok-4',
    suggestedModels: ['grok-4', 'grok-4-fast', 'grok-3-mini'],
    requiresApiKey: true,
    requiresBaseUrl: false,
    baseUrlEditable: false,
    defaultBaseUrl: 'https://api.x.ai/v1',
    apiKeyHint: 'xai-…',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    defaultModel: 'mistral-large-latest',
    suggestedModels: ['mistral-large-latest', 'mistral-medium-latest', 'magistral-medium-latest'],
    requiresApiKey: true,
    requiresBaseUrl: false,
    baseUrlEditable: false,
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    apiKeyHint: '…',
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    defaultModel: 'llama3.1',
    suggestedModels: ['llama3.1', 'qwen3', 'mistral', 'gemma3'],
    requiresApiKey: false,
    requiresBaseUrl: false,
    baseUrlEditable: false,
    defaultBaseUrl: 'http://localhost:11434/v1',
    apiKeyHint: 'not required',
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-compatible',
    defaultModel: '',
    suggestedModels: [],
    requiresApiKey: false,
    requiresBaseUrl: true,
    baseUrlEditable: true,
    defaultBaseUrl: '',
    apiKeyHint: 'optional',
  },
];

const CUSTOM_PRESET: ProviderPreset = {
  id: 'custom',
  label: 'Custom OpenAI-compatible',
  defaultModel: '',
  suggestedModels: [],
  requiresApiKey: false,
  requiresBaseUrl: true,
  baseUrlEditable: true,
  defaultBaseUrl: '',
  apiKeyHint: 'optional',
};

export function getPreset(id: ProviderId): ProviderPreset {
  const preset = PROVIDERS.find((candidate) => candidate.id === id);
  return preset ?? CUSTOM_PRESET;
}

export function resolveModelName(config: AiConfig): string {
  return config.model.trim() !== '' ? config.model.trim() : getPreset(config.providerId).defaultModel;
}

function sameOriginUrl(path: string): string {
  if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
    return new URL(path, window.location.origin).toString();
  }
  return path;
}

export function resolveBaseUrl(config: AiConfig): string {
  const configured = config.baseUrl.trim();
  if (configured !== '') return configured;
  const preset = getPreset(config.providerId);
  if (config.providerId === 'opencode') return sameOriginUrl(preset.defaultBaseUrl);
  return preset.defaultBaseUrl;
}

/** Whether the selected provider/model has a server-side web search tool. */
export function supportsWebSearch(config: AiConfig): boolean {
  if (
    config.providerId === 'openai' ||
    config.providerId === 'anthropic' ||
    config.providerId === 'google'
  ) {
    return true;
  }
  if (
    config.providerId !== 'deepseek' ||
    resolveModelName(config).toLowerCase() !== 'deepseek-flash'
  ) {
    return false;
  }
  try {
    return new URL(resolveBaseUrl(config)).hostname === 'api.deepseek.com';
  } catch {
    return false;
  }
}

interface WebSearchSource {
  readonly [key: string]: string;
  readonly title: string;
  readonly url: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function parseWebSearchSources(body: unknown): WebSearchSource[] {
  const root = asRecord(body);
  const choices = root?.['choices'];
  const message =
    Array.isArray(choices) && choices.length > 0
      ? asRecord(asRecord(choices[0])?.['message'])
      : null;
  if (message === null) return [];

  const sources = new Map<string, WebSearchSource>();
  const addSource = (urlValue: unknown, titleValue: unknown, fallback?: unknown): void => {
    if (typeof urlValue !== 'string') return;
    try {
      const url = new URL(urlValue);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
      const title =
        typeof titleValue === 'string' && titleValue.trim() !== ''
          ? titleValue.trim()
          : typeof fallback === 'string' && fallback.trim() !== ''
            ? fallback.trim()
            : url.hostname;
      sources.set(url.href, { title, url: url.href });
    } catch {
      // Ignore malformed provider citations.
    }
  };

  const annotations = message['annotations'];
  if (Array.isArray(annotations)) {
    for (const annotation of annotations) {
      const citation = asRecord(asRecord(annotation)?.['url_citation']);
      if (citation !== null) addSource(citation['url'], citation['title']);
    }
  }

  const serverToolCalls = message['server_tool_calls'];
  if (Array.isArray(serverToolCalls)) {
    for (const step of serverToolCalls) {
      const calls = asRecord(step)?.['calls'];
      if (!Array.isArray(calls)) continue;
      for (const call of calls) {
        const found = asRecord(call)?.['sources'];
        if (!Array.isArray(found)) continue;
        for (const source of found) {
          const record = asRecord(source);
          if (record !== null) {
            addSource(record['url'], record['title'], record['site_name']);
          }
        }
      }
    }
  }
  return [...sources.values()];
}

const deepSeekWebSearchMetadata: MetadataExtractor = {
  extractMetadata({ parsedBody }) {
    const sources = parseWebSearchSources(parsedBody);
    return Promise.resolve(
      sources.length > 0 ? { deepseek: { webSearchSources: sources } } : undefined,
    );
  },
  createStreamExtractor() {
    return {
      processChunk: () => undefined,
      buildMetadata: () => undefined,
    };
  },
};

/**
 * DeepSeek V4 models reason by default, and reasoning tokens count against the output budget,
 * which can leave a response with no visible answer. Different endpoints spell the off-switch
 * differently, so send the one the resolved endpoint understands.
 */
export function resolveReasoningOffOptions(config: AiConfig): StreamTextProviderOptions | undefined {
  const model = resolveModelName(config).toLowerCase();
  if (config.providerId !== 'deepseek' && !model.includes('deepseek')) {
    return undefined;
  }
  const provider = getPreset(config.providerId).id;
  const baseUrl = resolveBaseUrl(config).toLowerCase();
  if (baseUrl.includes('openrouter.ai')) {
    return { [provider]: { reasoning: { enabled: false } } };
  }
  return { [provider]: { thinking: { type: 'disabled' } } };
}

export async function createLanguageModel(
  config: AiConfig,
  options: { readonly webSearch?: boolean } = {},
): Promise<LanguageModel> {
  const model = resolveModelName(config);
  const apiKey = config.apiKey.trim();
  if (options.webSearch === true && !supportsWebSearch(config)) {
    throw new Error(
      'Web search is available with DeepSeek Flash, OpenAI, Anthropic, or Google Gemini.',
    );
  }

  switch (config.providerId) {
    case 'openai': {
      const { createOpenAI } = await import('@ai-sdk/openai');
      return createOpenAI({ apiKey })(model);
    }
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic');
      return createAnthropic({
        apiKey,
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
      })(model);
    }
    case 'google': {
      const { createGoogle } = await import('@ai-sdk/google');
      return createGoogle({ apiKey })(model);
    }
    case 'deepseek': {
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible');
      const preset = getPreset(config.providerId);
      const baseURL = resolveBaseUrl(config);
      if (baseURL === '') {
        throw new Error(`Add a base URL for ${preset.label}.`);
      }
      const provider = createOpenAICompatible({
        name: preset.id,
        baseURL,
        ...(apiKey !== '' ? { apiKey } : {}),
        ...(options.webSearch === true
          ? {
              transformRequestBody: (body) => ({
                ...body,
                thinking: { type: 'disabled' },
                safety_check: { level: 'high' },
                tools: [{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }],
              }),
              metadataExtractor: deepSeekWebSearchMetadata,
            }
          : {}),
      });
      return provider(model);
    }
    case 'opencode':
    case 'openrouter':
    case 'groq':
    case 'xai':
    case 'mistral':
    case 'ollama':
    case 'custom': {
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible');
      const preset = getPreset(config.providerId);
      const baseURL = resolveBaseUrl(config);
      if (baseURL === '') {
        throw new Error(`Add a base URL for ${preset.label}.`);
      }
      const provider = createOpenAICompatible({
        name: preset.id,
        baseURL,
        ...(apiKey !== '' ? { apiKey } : {}),
      });
      return provider(model);
    }
  }
}

export interface AiLanguageModel {
  readonly model: LanguageModel;
  readonly tools?: ToolSet;
}

/** Build a provider model plus its native web-search tool when supported. */
export async function createLanguageModelWithTools(config: AiConfig): Promise<AiLanguageModel> {
  const model = resolveModelName(config);
  const apiKey = config.apiKey.trim();

  switch (config.providerId) {
    case 'openai': {
      const { createOpenAI } = await import('@ai-sdk/openai');
      const provider = createOpenAI({ apiKey });
      return { model: provider.responses(model), tools: { web_search: provider.tools.webSearch() } };
    }
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic');
      const provider = createAnthropic({
        apiKey,
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
      });
      return {
        model: provider(model),
        tools: { web_search: provider.tools.webSearch_20250305({ maxUses: 5 }) },
      };
    }
    case 'google': {
      const { createGoogle } = await import('@ai-sdk/google');
      const provider = createGoogle({ apiKey });
      return { model: provider(model), tools: { web_search: provider.tools.googleSearch({}) } };
    }
    default:
      return { model: await createLanguageModel(config) };
  }
}
