import { generateText } from 'ai';
import {
  parsePlainEdition,
  type PlainEdition,
  type PlainReadingLevel,
} from '../lib/plainEditionSpec';
import { createLanguageModel, resolveModelName, resolveReasoningOffOptions } from './providers';
import type { AiConfig } from './types';

/** Longer passages are shortened around the middle so the JSON response fits. */
export const MAX_PLAIN_SOURCE_CHARS = 7_000;
const CACHE_LIMIT = 24;

export interface PlainEditionInput {
  readonly text: string;
  readonly label: string;
  readonly level: PlainReadingLevel;
}

export interface GetPlainEditionOptions {
  readonly force?: boolean;
  readonly signal?: AbortSignal;
}

const LEVEL_GUIDANCE: Readonly<Record<PlainReadingLevel, string>> = {
  new: 'The reader is intelligent but new to this field. Define every domain term, acronym, method, statistic, and symbol that a curious newcomer would not know. Expect roughly 10–40 terms for a dense page; use fewer for a short or simple passage.',
  some: 'The reader has some background in the field. Define specialized jargon, acronyms, methods, statistics, and unusual symbols, but skip basic concepts an adjacent-field reader would already know. Expect roughly 6–25 terms for a dense page.',
  expert:
    'The reader is a specialist in this field. Define only genuinely complex, nonstandard, or paper-specific terms and symbols, such as unusual methods, notation, or terms used with a special meaning. Expect roughly 3–15 terms for a dense page.',
};

const SCHEMA_EXAMPLE = [
  '{',
  '  "paragraphs": ["Plain-English paragraph one.", "Plain-English paragraph two."],',
  '  "terms": [',
  '    {"term": "alpha", "kind": "statistics", "definition": "The return left over after the known risk factors are accounted for.", "detail": "In this paper it is the average excess return of the strategy."}',
  '  ],',
  '  "formulas": [',
  '    {"source": "r_i = \\\\alpha + \\\\beta R_m + \\\\epsilon_i", "plainMeaning": "A stock’s return is its baseline return, plus its sensitivity to the market return, plus a residual.", "symbols": [{"tex": "\\\\alpha", "name": "alpha", "meaning": "The baseline return not explained by the market.", "unit": "percent"}, {"tex": "\\\\beta", "name": "beta", "meaning": "How much the stock moves when the market moves.", "unit": ""}]}',
  '  ]',
  '}',
].join(' ');

function plainEditionSystemPrompt(level: PlainReadingLevel): string {
  return [
    'You are a careful editor inside an ebook reader. Rewrite a dense passage into plain English for a specific reader without changing what the source says.',
    LEVEL_GUIDANCE[level],
    'Return ONLY one JSON object. Do not wrap it in code fences and do not add commentary. No extra keys. The shape is:',
    SCHEMA_EXAMPLE,
    'Rules for paragraphs:',
    '- Simplify the whole passage in the original order. Use clear sentences and shorter clauses, but do not summarize away details, examples, comparisons, limitations, or caveats.',
    '- Plain prose only: no Markdown, headings, bullet markers, code fences, or URLs.',
    '- Keep the real technical terms instead of replacing them with vague wording. A reader should learn the actual vocabulary.',
    '- Copy every number, percentage, currency amount, unit, and citation marker such as [12] exactly as written. Never spell numbers out, round them, or add new numbers or citations.',
    '- Preserve negation, possibility, and strength of evidence: "may", "might", "suggests", "is associated with", and "not significant" must not become stronger or weaker claims.',
    '- Do not add facts, opinions, examples, or advice that are not in the source.',
    'Rules for terms:',
    '- Define every term that fits the reader level above. Include jargon, acronyms, methods, statistical terms, unusual symbols, and terms used in a special way in this passage.',
    '- Every term must appear exactly in at least one simplified paragraph. Use the exact surface form from the simplified text (for example, "exposure", not "risk exposure" if only "exposure" appears). Multi-word terms are allowed.',
    '- List the terms in the order they first appear. No duplicates.',
    '- definition is one clear sentence of at most 25 words. detail is optional: one or two short sentences about why the term matters in this passage.',
    '- Write definitions in everyday words. If a definition needs another difficult word, either avoid that word or add it as its own term. Never define a term using itself or a circular phrase.',
    '- kind must be one of: jargon, acronym, method, statistics, symbol, other.',
    'Rules for formulas:',
    '- If the source contains a displayed equation or formula, copy that expression exactly into formulas[].source and explain it in plain words in plainMeaning. Do not recalculate it or repair it.',
    '- For each formula, define every symbol in symbols[]: tex is the symbol as written, name is its plain name, meaning is its role in this formula, and unit is its unit or an empty string.',
    '- Only include formulas whose source text appears in the passage. If there are none, return "formulas": [].',
    '- In prose, refer to a displayed formula in words (for example, "the formula below") or keep short inline symbols. Do not invent LaTeX.',
    'Keep the final JSON compact and valid.',
  ].join(' ');
}

/** Keep the middle of a long passage, where the page the reader is viewing sits. */
export function plainEditionInput(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_PLAIN_SOURCE_CHARS) {
    return trimmed;
  }
  const start = Math.floor((trimmed.length - MAX_PLAIN_SOURCE_CHARS) / 2);
  return trimmed.slice(start, start + MAX_PLAIN_SOURCE_CHARS);
}

function hashText(text: string): string {
  let hash = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(36);
}

function cacheKey(config: AiConfig, input: PlainEditionInput, source: string): string {
  return [
    config.providerId,
    resolveModelName(config),
    input.level,
    String(source.length),
    hashText(source),
  ].join('|');
}

const editionCache = new Map<string, PlainEdition>();

export function clearPlainEditionCache(): void {
  editionCache.clear();
}

export async function generatePlainEdition(
  config: AiConfig,
  input: PlainEditionInput,
  signal?: AbortSignal,
): Promise<PlainEdition> {
  const source = plainEditionInput(input.text);
  if (source === '') {
    throw new Error('There is no page text to simplify.');
  }

  const model = await createLanguageModel(config);
  const providerOptions = resolveReasoningOffOptions(config);
  const deepseek =
    config.providerId === 'deepseek' ||
    resolveModelName(config).toLowerCase().includes('deepseek');
  const timeout = AbortSignal.timeout(120_000);
  const result = await generateText({
    model,
    instructions: plainEditionSystemPrompt(input.level),
    prompt: `Source passage (${input.label}):\n"""\n${source}\n"""\n\nReturn the JSON now.`,
    maxOutputTokens: deepseek ? 32_768 : 8_192,
    maxRetries: 0,
    abortSignal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    ...(providerOptions === undefined ? {} : { providerOptions }),
  });

  const parsed = parsePlainEdition(result.text, source, input.level);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.edition;
}

/**
 * Generate once per source + reader level + model. Changing view or definition
 * toggles never calls the model; reopening a page in the same session reuses it.
 */
export async function getPlainEdition(
  config: AiConfig,
  input: PlainEditionInput,
  options: GetPlainEditionOptions = {},
): Promise<PlainEdition> {
  const source = plainEditionInput(input.text);
  if (source === '') {
    throw new Error('There is no page text to simplify.');
  }
  const key = cacheKey(config, input, source);
  if (options.force !== true) {
    const cached = editionCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
  }

  const edition = await generatePlainEdition(
    config,
    { ...input, text: source },
    options.signal,
  );
  if (editionCache.has(key)) {
    editionCache.delete(key);
  }
  editionCache.set(key, edition);
  while (editionCache.size > CACHE_LIMIT) {
    const oldest = editionCache.keys().next();
    if (oldest.done === true) {
      break;
    }
    editionCache.delete(oldest.value);
  }
  return edition;
}
