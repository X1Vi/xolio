import { generateText } from 'ai';
import { createLanguageModel, resolveModelName, resolveReasoningOffOptions } from './providers';
import type { AiConfig } from './types';

export interface WordMeaning {
  readonly word: string;
  readonly meaning: string;
}

export interface PassageTranslation {
  readonly translation: string;
  readonly glossary: readonly WordMeaning[];
}

/** Longer passages are cut so a full-page translation fits every output budget. */
export const MAX_TRANSLATE_CHARS = 6000;
const MAX_GLOSSARY_WORDS = 300;

/**
 * Reading contexts can include neighbouring pages. Keep the middle of the
 * context, which is where the page the reader is looking at sits.
 */
export function translationInput(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_TRANSLATE_CHARS) {
    return trimmed;
  }
  const start = Math.floor((trimmed.length - MAX_TRANSLATE_CHARS) / 2);
  return trimmed.slice(start, start + MAX_TRANSLATE_CHARS);
}

const TRANSLATE_SYSTEM = [
  'You are a translation assistant inside an ebook reader.',
  'Translate the entire supplied passage into clear, natural English, preserving paragraph breaks and the original order. Do not summarize.',
  'If the passage is already English, rewrite it in plain English and still provide the glossary.',
  'Also build a glossary that covers as many distinct words of the passage as possible, so a reader can hover any word and see what it means in English.',
  'Each glossary entry maps a word exactly as it appears in the passage (lowercase, without punctuation, keep inflected forms) to a short English meaning or definition of at most eight words.',
  'Include at most 300 entries. Prefer less common words, but cover as many distinct words as the budget allows. Skip proper names, numbers, and punctuation-only tokens.',
  'Respond with JSON only: {"translation": "...", "glossary": {"word": "meaning"}}. Do not wrap it in code fences.',
].join(' ');

function addGlossaryEntry(
  glossary: WordMeaning[],
  seen: Set<string>,
  wordValue: unknown,
  meaningValue: unknown,
): void {
  const word = typeof wordValue === 'string' ? wordValue.trim() : '';
  const meaning = typeof meaningValue === 'string' ? meaningValue.trim() : '';
  if (word === '' || meaning === '') {
    return;
  }
  const key = word.toLowerCase();
  if (seen.has(key) || glossary.length >= MAX_GLOSSARY_WORDS) {
    return;
  }
  seen.add(key);
  glossary.push({ word, meaning });
}

function readGlossary(value: unknown): WordMeaning[] {
  const glossary: WordMeaning[] = [];
  const seen = new Set<string>();
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const record = entry as Record<string, unknown>;
      addGlossaryEntry(glossary, seen, record['word'], record['meaning']);
    }
    return glossary;
  }
  if (typeof value === 'object' && value !== null) {
    for (const [word, meaning] of Object.entries(value)) {
      addGlossaryEntry(glossary, seen, word, meaning);
    }
  }
  return glossary;
}

/** Pull a translation and glossary out of a model response. */
export function parseTranslation(raw: string): PassageTranslation | null {
  const text = raw.trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return null;
  }
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const translation = parsed['translation'];
    if (typeof translation !== 'string' || translation.trim() === '') {
      return null;
    }
    return {
      translation: translation.trim(),
      glossary: readGlossary(parsed['glossary']),
    };
  } catch {
    return null;
  }
}

export async function translatePassage(
  config: AiConfig,
  passage: string,
  signal?: AbortSignal,
): Promise<PassageTranslation> {
  const trimmed = passage.trim();
  if (trimmed === '') {
    throw new Error('There is no page text to translate.');
  }
  const model = await createLanguageModel(config);
  const providerOptions = resolveReasoningOffOptions(config);
  const deepseek =
    config.providerId === 'deepseek' ||
    resolveModelName(config).toLowerCase().includes('deepseek');
  const input = translationInput(trimmed);
  const timeout = AbortSignal.timeout(120_000);
  const result = await generateText({
    model,
    system: TRANSLATE_SYSTEM,
    prompt: `Passage:\n"""\n${input}\n"""`,
    maxOutputTokens: deepseek ? 32_768 : 8192,
    maxRetries: 0,
    abortSignal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    ...(providerOptions === undefined ? {} : { providerOptions }),
  });
  const parsed = parseTranslation(result.text);
  if (parsed !== null) {
    return parsed;
  }
  const fallback = result.text.trim();
  if (fallback === '' || fallback.startsWith('{') || fallback.startsWith('```')) {
    throw new Error(
      'The model did not return a usable translation. Try again or choose another model.',
    );
  }
  return { translation: fallback, glossary: [] };
}
