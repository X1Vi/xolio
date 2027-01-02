import { z } from 'zod';

export const PLAIN_READING_LEVELS = ['new', 'some', 'expert'] as const;
export type PlainReadingLevel = (typeof PLAIN_READING_LEVELS)[number];

export const PLAIN_READING_LEVEL_LABELS: Readonly<Record<PlainReadingLevel, string>> = {
  new: 'New to this field',
  some: 'Some background',
  expert: 'Specialist',
};

export const PLAIN_READING_LEVEL_SHORT_LABELS: Readonly<Record<PlainReadingLevel, string>> = {
  new: 'New',
  some: 'Some',
  expert: 'Expert',
};

export const PLAIN_TERM_KINDS = [
  'jargon',
  'acronym',
  'method',
  'statistics',
  'symbol',
  'other',
] as const;
export type PlainTermKind = (typeof PLAIN_TERM_KINDS)[number];

export const PLAIN_TERM_KIND_LABELS: Readonly<Record<PlainTermKind, string>> = {
  jargon: 'Term',
  acronym: 'Acronym',
  method: 'Method',
  statistics: 'Statistics',
  symbol: 'Symbol',
  other: 'Term',
};

export const MAX_PLAIN_PARAGRAPHS = 40;
export const MAX_PLAIN_FORMULAS = 8;
export const MAX_PLAIN_FORMULA_SYMBOLS = 16;
export const MAX_PLAIN_TERMS_BY_LEVEL: Readonly<Record<PlainReadingLevel, number>> = {
  new: 60,
  some: 45,
  expert: 30,
};

export interface PlainTerm {
  readonly id: string;
  readonly term: string;
  readonly kind: PlainTermKind;
  readonly definition: string;
  readonly detail: string;
}

export interface PlainFormulaSymbol {
  readonly tex: string;
  readonly name: string;
  readonly meaning: string;
  readonly unit: string;
}

export interface PlainFormula {
  readonly id: string;
  readonly source: string;
  readonly plainMeaning: string;
  readonly symbols: readonly PlainFormulaSymbol[];
}

export interface PlainEdition {
  readonly paragraphs: readonly string[];
  readonly terms: readonly PlainTerm[];
  readonly formulas: readonly PlainFormula[];
  readonly level: PlainReadingLevel;
  readonly warnings: readonly string[];
}

export type PlainEditionParseResult =
  | { readonly ok: true; readonly edition: PlainEdition }
  | { readonly ok: false; readonly error: string };

const requiredText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} must be at most ${max} characters.`);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value ?? '');

const rawTermSchema = z.object({
  term: requiredText(120, 'Term'),
  kind: z.enum(PLAIN_TERM_KINDS).catch('other'),
  definition: requiredText(400, 'Definition'),
  detail: optionalText(1_200),
});

const rawFormulaSymbolSchema = z.object({
  tex: requiredText(120, 'Symbol TeX'),
  name: requiredText(120, 'Symbol name'),
  meaning: requiredText(500, 'Symbol meaning'),
  unit: optionalText(80),
});

const rawFormulaSchema = z.object({
  source: requiredText(600, 'Formula source'),
  plainMeaning: requiredText(800, 'Formula meaning'),
  symbols: z.array(rawFormulaSymbolSchema).max(MAX_PLAIN_FORMULA_SYMBOLS).default([]),
});

const rawEditionSchema = z.object({
  paragraphs: z.array(requiredText(1_800, 'Paragraph')).min(1).max(MAX_PLAIN_PARAGRAPHS),
  terms: z.array(rawTermSchema).max(100).default([]),
  formulas: z.array(rawFormulaSchema).max(10).default([]),
});

export interface PlainTermLike {
  readonly id: string;
  readonly term: string;
}

export type PlainTextSegment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'term'; readonly text: string; readonly termId: string };

export interface MatchPlainTermsOptions {
  readonly markAllOccurrences?: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function termPatternSource(term: string): string {
  return term
    .trim()
    .split(/\s+/)
    .map(escapeRegExp)
    .join('\\s+');
}

function isWordCharacter(value: string | undefined): boolean {
  return value !== undefined && value !== '' && /[\p{L}\p{N}_]/u.test(value);
}

function hasWholeWordBoundaries(text: string, index: number, raw: string, term: string): boolean {
  const trimmed = term.trim();
  const first = trimmed.charAt(0);
  const last = trimmed.charAt(trimmed.length - 1);
  if (isWordCharacter(first) && isWordCharacter(text.charAt(index - 1))) {
    return false;
  }
  if (
    isWordCharacter(last) &&
    isWordCharacter(text.charAt(index + raw.length))
  ) {
    return false;
  }
  return true;
}

export function normalizeTermKey(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function cleanGeneratedText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeForSourceMatch(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Split text into plain segments and interactive term segments. Terms are
 * matched case-insensitively, can contain multiple words, and are marked only
 * on their first occurrence by default so the page stays readable.
 */
export function matchPlainTerms(
  text: string,
  terms: readonly PlainTermLike[],
  options: MatchPlainTermsOptions = {},
): readonly PlainTextSegment[] {
  if (text === '') {
    return [];
  }
  const cleanTerms = terms
    .map((term) => ({ id: term.id, term: term.term.trim() }))
    .filter((term) => term.term !== '')
    .sort((left, right) => right.term.length - left.term.length);
  if (cleanTerms.length === 0) {
    return [{ kind: 'text', text }];
  }

  const byKey = new Map<
    string,
    { readonly id: string; readonly term: string; readonly source: string }
  >();
  const patterns: string[] = [];
  for (const term of cleanTerms) {
    const key = normalizeTermKey(term.term);
    if (key === '' || byKey.has(key)) {
      continue;
    }
    const source = termPatternSource(term.term);
    byKey.set(key, { id: term.id, term: term.term, source });
    patterns.push(source);
  }
  if (patterns.length === 0) {
    return [{ kind: 'text', text }];
  }

  const matcher = new RegExp(patterns.join('|'), 'giu');
  const markAll = options.markAllOccurrences === true;
  const marked = new Set<string>();
  const segments: PlainTextSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(matcher)) {
    const index = match.index;
    const raw = match[0];
    const entry = byKey.get(normalizeTermKey(raw));
    if (entry === undefined) {
      continue;
    }
    if (!hasWholeWordBoundaries(text, index, raw, entry.term)) {
      continue;
    }
    if (!markAll && marked.has(entry.id)) {
      continue;
    }
    if (index > cursor) {
      segments.push({ kind: 'text', text: text.slice(cursor, index) });
    }
    segments.push({ kind: 'term', text: raw, termId: entry.id });
    marked.add(entry.id);
    cursor = index + raw.length;
  }

  if (cursor < text.length) {
    segments.push({ kind: 'text', text: text.slice(cursor) });
  }
  return segments.length > 0 ? segments : [{ kind: 'text', text }];
}

function numberTokens(text: string): ReadonlySet<string> {
  const tokens = new Set<string>();
  for (const match of text.matchAll(/\d[\d,]*(?:\.\d+)?%?/g)) {
    tokens.add(match[0].replace(/,/g, ''));
  }
  return tokens;
}

function citationTokens(text: string): ReadonlySet<string> {
  const tokens = new Set<string>();
  for (const match of text.matchAll(/\[\d+(?:\s*[,;–-]\s*\d+)*\]/g)) {
    tokens.add(match[0].replace(/\s+/g, ''));
  }
  return tokens;
}

function difference(left: ReadonlySet<string>, right: ReadonlySet<string>): string[] {
  return [...left].filter((token) => !right.has(token));
}

function listPreview(values: readonly string[]): string {
  const shown = values.slice(0, 6).join(', ');
  return values.length > 6 ? `${shown}, …` : shown;
}

function verifyNumbersAndCitations(
  sourceText: string,
  edition: Omit<PlainEdition, 'warnings'>,
  droppedTerms: number,
  droppedFormulas: number,
): string[] {
  const warnings: string[] = [];
  const outputText = [
    ...edition.paragraphs,
    ...edition.formulas.map((formula) => formula.source),
  ].join('\n');

  const sourceNumbers = numberTokens(sourceText);
  const outputNumbers = numberTokens(outputText);
  const missingNumbers = difference(sourceNumbers, outputNumbers);
  const addedNumbers = difference(outputNumbers, sourceNumbers);
  if (missingNumbers.length > 0) {
    warnings.push(
      `Number check: ${String(missingNumbers.length)} number(s) from the source were not found in the simplified text (${listPreview(missingNumbers)}).`,
    );
  }
  if (addedNumbers.length > 0) {
    warnings.push(
      `Number check: ${String(addedNumbers.length)} number(s) in the simplified text were not in the source (${listPreview(addedNumbers)}).`,
    );
  }

  const missingCitations = difference(citationTokens(sourceText), citationTokens(outputText));
  if (missingCitations.length > 0) {
    warnings.push(
      `Citation check: ${String(missingCitations.length)} citation marker(s) from the source were not found (${listPreview(missingCitations)}).`,
    );
  }

  if (droppedTerms > 0) {
    warnings.push(
      `${String(droppedTerms)} suggested term(s) were omitted because they did not appear in the simplified text or exceeded the glossary limit.`,
    );
  }
  if (droppedFormulas > 0) {
    warnings.push(
      `${String(droppedFormulas)} formula candidate(s) were omitted because they did not match the source text.`,
    );
  }
  return warnings;
}

/** Parse and validate the JSON returned by the model, then drop ungrounded items. */
export function parsePlainEdition(
  raw: string,
  sourceText: string,
  level: PlainReadingLevel,
): PlainEditionParseResult {
  const text = raw.trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return { ok: false, error: 'The model did not return a usable plain edition.' };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text.slice(start, end + 1)) as unknown;
  } catch {
    return { ok: false, error: 'The model returned invalid JSON for the plain edition.' };
  }

  const parsed = rawEditionSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return { ok: false, error: 'The model returned an incomplete plain edition. Try again or choose another model.' };
  }

  const paragraphs = parsed.data.paragraphs
    .map(cleanGeneratedText)
    .filter((paragraph) => paragraph !== '');
  if (paragraphs.length === 0) {
    return { ok: false, error: 'The model returned an empty plain edition.' };
  }

  const seenTerms = new Set<string>();
  const candidateTerms: PlainTerm[] = [];
  for (const candidate of parsed.data.terms) {
    const term = cleanGeneratedText(candidate.term);
    const key = normalizeTermKey(term);
    if (key === '' || seenTerms.has(key)) {
      continue;
    }
    seenTerms.add(key);
    candidateTerms.push({
      id: `t${String(candidateTerms.length + 1)}`,
      term,
      kind: candidate.kind,
      definition: cleanGeneratedText(candidate.definition),
      detail: cleanGeneratedText(candidate.detail),
    });
  }

  const usedCandidateIds = new Set<string>();
  for (const paragraph of paragraphs) {
    for (const segment of matchPlainTerms(paragraph, candidateTerms, { markAllOccurrences: true })) {
      if (segment.kind === 'term') {
        usedCandidateIds.add(segment.termId);
      }
    }
  }
  const groundedTerms = candidateTerms.filter((term) => usedCandidateIds.has(term.id));
  const terms = groundedTerms.slice(0, MAX_PLAIN_TERMS_BY_LEVEL[level]);
  const droppedTerms = candidateTerms.length - terms.length;

  const sourceNormalized = normalizeForSourceMatch(sourceText);
  const seenFormulaSources = new Set<string>();
  const formulas: PlainFormula[] = [];
  let droppedFormulas = 0;
  for (const candidate of parsed.data.formulas) {
    if (formulas.length >= MAX_PLAIN_FORMULAS) {
      droppedFormulas += 1;
      continue;
    }
    const source = candidate.source.trim();
    const sourceKey = normalizeForSourceMatch(source);
    if (sourceKey === '' || seenFormulaSources.has(sourceKey)) {
      continue;
    }
    if (!sourceNormalized.includes(sourceKey)) {
      droppedFormulas += 1;
      continue;
    }
    seenFormulaSources.add(sourceKey);
    const symbols: PlainFormulaSymbol[] = candidate.symbols.map((symbol) => ({
      tex: cleanGeneratedText(symbol.tex),
      name: cleanGeneratedText(symbol.name),
      meaning: cleanGeneratedText(symbol.meaning),
      unit: cleanGeneratedText(symbol.unit),
    }));
    formulas.push({
      id: `f${String(formulas.length + 1)}`,
      source,
      plainMeaning: cleanGeneratedText(candidate.plainMeaning),
      symbols,
    });
  }

  const withoutWarnings: Omit<PlainEdition, 'warnings'> = {
    paragraphs,
    terms,
    formulas,
    level,
  };
  const warnings = verifyNumbersAndCitations(
    sourceText,
    withoutWarnings,
    droppedTerms,
    droppedFormulas,
  );
  return { ok: true, edition: { ...withoutWarnings, warnings } };
}

/** Clean text for the concise export: no term markers, glossary, or symbol chips. */
export function conciseMarkdown(edition: PlainEdition): string {
  const blocks: string[] = [...edition.paragraphs];
  for (const formula of edition.formulas) {
    const safeFormula = formula.source.replace(/`/g, '\\`');
    blocks.push(`**Formula:** \`${safeFormula}\`\n\n*In words:* ${formula.plainMeaning}`);
  }
  return `${blocks.join('\n\n')}\n`;
}
