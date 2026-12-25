import type {
  QuoteAudit,
  QuoteAuditEntry,
  RetrievedPassage,
  RunTotals,
  SourceRef,
  TraceStep,
} from "./types";

export function totalsFromSteps(steps: readonly TraceStep[]): RunTotals {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let latencyMs = 0;
  let remoteCalls = 0;
  let costSum = 0;
  let anyCost = false;
  for (const step of steps) {
    inputTokens += step.inputTokens;
    outputTokens += step.outputTokens;
    cacheReadTokens += step.cacheReadTokens ?? 0;
    latencyMs += step.latencyMs;
    remoteCalls += step.remoteCalls;
    if (step.costUsd !== undefined && step.costUsd !== null) {
      costSum += step.costUsd;
      anyCost = true;
    }
  }
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    costUsd: anyCost ? Math.round(costSum * 1_000_000) / 1_000_000 : null,
    latencyMs,
    remoteCalls,
  };
}

export function sumTotals(list: readonly RunTotals[]): RunTotals {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let latencyMs = 0;
  let remoteCalls = 0;
  let costSum = 0;
  let anyCost = false;
  for (const totals of list) {
    inputTokens += totals.inputTokens;
    outputTokens += totals.outputTokens;
    cacheReadTokens += totals.cacheReadTokens;
    latencyMs += totals.latencyMs;
    remoteCalls += totals.remoteCalls;
    if (totals.costUsd !== null) {
      costSum += totals.costUsd;
      anyCost = true;
    }
  }
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    costUsd: anyCost ? Math.round(costSum * 1_000_000) / 1_000_000 : null,
    latencyMs,
    remoteCalls,
  };
}

export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
  if (count >= 10_000) return `${(count / 1_000).toFixed(1)}k`;
  return count.toLocaleString();
}

export function formatUsd(value: number | null): string {
  if (value === null) return "n/a";
  if (value === 0) return "$0";
  if (value < 0.01) return `$${value.toFixed(5)}`;
  return `$${value.toFixed(4)}`;
}

export interface CitationAudit {
  /** Citation strings found in the answer. */
  readonly citations: readonly string[];
  /** Refs from answer-influencing steps that the answer cites. */
  readonly citedRefs: readonly SourceRef[];
  /** Refs from answer-influencing steps never mentioned in the answer. */
  readonly uncitedRefs: readonly SourceRef[];
  /** Citations that matched no recorded source label. */
  readonly unknown: readonly string[];
}

function normalizeCitation(value: string): string {
  return value
    .toLowerCase()
    .replace(/[·•–—]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Cross-check bracketed citations in a final answer against the references of
 * steps marked as influencing that answer. Supports label citations like
 * `[Ch. 2 · p. 41]`, chapter-only citations like `[Ch. 2]`, and numeric style
 * `[1]` mapped to the given passages.
 */
export function auditCitations(
  answer: string,
  steps: readonly TraceStep[],
  passages: readonly RetrievedPassage[] = [],
): CitationAudit {
  const raw: string[] = [];
  const pattern = /\[([^\]\n]{1,80})\](?!\()/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(answer)) !== null) {
    const token = (match[1] ?? "").trim();
    if (token === "" || token.startsWith("XREF")) continue;
    raw.push(token);
  }
  const citations = [...new Set(raw)];
  const answerRefs = new Map<string, SourceRef>();
  for (const step of steps) {
    if (step.usedInAnswer !== true) continue;
    for (const ref of step.refs) answerRefs.set(`${ref.label}|${ref.sourceId}`, ref);
  }
  if (answerRefs.size === 0) {
    for (const step of steps) {
      for (const ref of step.refs) answerRefs.set(`${ref.label}|${ref.sourceId}`, ref);
    }
  }
  const refs = [...answerRefs.values()];
  const citedKeys = new Set<string>();
  const unknown: string[] = [];
  for (const citation of citations) {
    if (/^\d+$/.test(citation)) {
      const index = Number(citation) - 1;
      const passage = passages[index];
      if (passage === undefined) {
        unknown.push(citation);
        continue;
      }
      const key = `${passage.ref.label}|${passage.ref.sourceId}`;
      citedKeys.add(key);
      answerRefs.set(key, passage.ref);
      continue;
    }
    const norm = normalizeCitation(citation);
    if (norm === "") continue;
    const chapterOnly = /^ch(?:apter)? (\d+)$/.exec(norm);
    let matched = false;
    for (const ref of refs) {
      const label = normalizeCitation(ref.label);
      const chapterLabel = normalizeCitation(`Ch. ${ref.chapter}`);
      const matchesLabel =
        label.includes(norm) ||
        norm.includes(label) ||
        chapterLabel.includes(norm) ||
        (chapterOnly !== null && chapterOnly[1] === String(ref.chapter)) ||
        (ref.section !== undefined && normalizeCitation(ref.section).includes(norm));
      if (matchesLabel) {
        citedKeys.add(`${ref.label}|${ref.sourceId}`);
        matched = true;
      }
    }
    if (!matched) unknown.push(citation);
  }
  const allRefs = [...answerRefs.values()];
  return {
    citations,
    citedRefs: allRefs.filter((ref) => citedKeys.has(`${ref.label}|${ref.sourceId}`)),
    uncitedRefs: refs.filter((ref) => !citedKeys.has(`${ref.label}|${ref.sourceId}`)),
    unknown,
  };
}

const ZERO_WIDTH_OR_SOFT_HYPHEN = /[\u200B-\u200D\uFEFF\u00AD]/g;
const LINE_BREAK_HYPHEN = /(\p{L})-\s*\n\s*(\p{L})/gu;
const BRACKETED_NOTE = /\[[^\]\n]{1,80}\]/g;

function normalizeQuoteText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(ZERO_WIDTH_OR_SOFT_HYPHEN, "")
    .replace(LINE_BREAK_HYPHEN, "$1$2")
    .replace(BRACKETED_NOTE, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function stripCodeForQuotes(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`\n]*`/g, " ");
}

/** Extract quoted spans from an answer, ignoring fenced/inline code. */
export function extractQuotedSpans(text: string): string[] {
  const cleaned = stripCodeForQuotes(text);
  const spans: string[] = [];
  const seen = new Set<string>();
  const patterns = [
    /"([^"]{8,500}?)"/g,
    /“([^“”]{8,500}?)”/g,
    /«([^«»]{8,500}?)»/g,
    /„([^“”]{8,500}?)“/g,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(cleaned)) !== null) {
      const raw = (match[1] ?? "").replace(/\s+/g, " ").trim();
      const normalized = normalizeQuoteText(raw);
      // Very short quotes match too many passages to be meaningful evidence.
      if (normalized.length < 8 || seen.has(normalized)) continue;
      seen.add(normalized);
      spans.push(raw);
    }
  }
  return spans;
}

function quoteSegments(quote: string): string[] {
  return quote
    .split(/\.{3,}|…|⋯/)
    .map((segment) => normalizeQuoteText(segment))
    .filter((segment) => segment.length >= 4);
}

function sourceContainsSegments(source: string, segments: readonly string[]): boolean {
  const padded = ` ${source} `;
  let from = 0;
  for (const segment of segments) {
    const needle = ` ${segment} `;
    const index = padded.indexOf(needle, from);
    if (index < 0) return false;
    from = index + needle.length - 1;
  }
  return true;
}

/**
 * Check quoted spans in an answer against source text (retrieved passages).
 * Formatting, punctuation, case, and ellipsis segments are tolerated; changed
 * or invented words are not.
 */
export function auditQuotes(answer: string, sourceTexts: readonly string[]): QuoteAudit {
  const normalizedSources = sourceTexts
    .map((text) => normalizeQuoteText(text))
    .filter((text) => text !== "");
  const entries: QuoteAuditEntry[] = [];
  for (const quote of extractQuotedSpans(answer)) {
    const segments = quoteSegments(quote);
    const verified =
      segments.length > 0 &&
      normalizedSources.some((source) => sourceContainsSegments(source, segments));
    entries.push({ quote, verified });
  }
  const verified = entries.filter((entry) => entry.verified).length;
  return {
    entries,
    total: entries.length,
    verified,
    unverified: entries.length - verified,
  };
}
