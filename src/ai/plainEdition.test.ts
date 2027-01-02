import { generateText } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPlainEditionCache,
  generatePlainEdition,
  getPlainEdition,
  plainEditionInput,
  MAX_PLAIN_SOURCE_CHARS,
} from './plainEdition';
import type { AiConfig } from './types';

vi.mock('ai', () => ({ generateText: vi.fn() }));
vi.mock('./providers', () => ({
  createLanguageModel: vi.fn().mockResolvedValue({}),
  resolveModelName: vi.fn((value: AiConfig) => value.model || 'test-model'),
  resolveReasoningOffOptions: vi.fn(() => undefined),
}));

const config: AiConfig = {
  providerId: 'openai',
  model: 'gpt-test',
  apiKey: 'test-key',
  baseUrl: '',
  remember: false,
};

const source = 'The fund earned alpha [1] after known risks were removed.';
const validJson = JSON.stringify({
  paragraphs: ['The fund earned alpha [1] after known risks were removed.'],
  terms: [
    {
      term: 'alpha',
      kind: 'statistics',
      definition: 'The return left after known risks are removed.',
      detail: '',
    },
  ],
  formulas: [],
});

beforeEach(() => {
  vi.mocked(generateText).mockReset();
  clearPlainEditionCache();
});

describe('plainEditionInput', () => {
  it('keeps short passages intact and the middle of long passages', () => {
    expect(plainEditionInput('  short text  ')).toBe('short text');
    const long = `START${'a'.repeat(MAX_PLAIN_SOURCE_CHARS)}END`;
    const result = plainEditionInput(long);
    expect(result).toHaveLength(MAX_PLAIN_SOURCE_CHARS);
    expect(result.startsWith('START')).toBe(false);
    expect(result.endsWith('END')).toBe(false);
  });
});

describe('generatePlainEdition', () => {
  it('sends the reader-level instructions and returns the validated edition', async () => {
    vi.mocked(generateText).mockResolvedValue({ text: validJson } as never);

    const result = await generatePlainEdition(config, {
      text: source,
      label: 'Page 2 / 10',
      level: 'some',
    });

    expect(result.paragraphs).toEqual(['The fund earned alpha [1] after known risks were removed.']);
    expect(result.terms[0]?.definition).toBe('The return left after known risks are removed.');
    expect(result.level).toBe('some');

    const call = vi.mocked(generateText).mock.calls[0]?.[0];
    expect(call).toBeDefined();
    expect(call?.instructions).toContain('some background in the field');
    expect(call?.prompt).toContain(source);
    expect(call?.prompt).toContain('Page 2 / 10');
    expect(call?.maxOutputTokens).toBe(8_192);
  });

  it('throws a readable error when the model returns unusable JSON', async () => {
    vi.mocked(generateText).mockResolvedValue({ text: 'not json' } as never);
    await expect(
      generatePlainEdition(config, { text: source, label: 'Page 1', level: 'expert' }),
    ).rejects.toThrow('The model did not return a usable plain edition.');
  });
});

describe('getPlainEdition', () => {
  it('reuses a cached edition per source, level, and model, and regenerates only when forced', async () => {
    vi.mocked(generateText).mockResolvedValue({ text: validJson } as never);
    const input = { text: source, label: 'Page 1', level: 'some' as const };

    const first = await getPlainEdition(config, input);
    const second = await getPlainEdition(config, input);
    expect(second).toBe(first);
    expect(generateText).toHaveBeenCalledTimes(1);

    await getPlainEdition(config, { ...input, level: 'new' });
    expect(generateText).toHaveBeenCalledTimes(2);

    await getPlainEdition(config, input, { force: true });
    expect(generateText).toHaveBeenCalledTimes(3);
  });

  it('keeps separate cache entries for different models', async () => {
    vi.mocked(generateText).mockResolvedValue({ text: validJson } as never);
    const input = { text: source, label: 'Page 1', level: 'some' as const };

    await getPlainEdition(config, input);
    await getPlainEdition({ ...config, model: 'other-model' }, input);
    expect(generateText).toHaveBeenCalledTimes(2);
  });
});
