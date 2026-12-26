import { INDEX_LIMITS, type DocumentIndex, type RetrievedPassage } from "../types";

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "been",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "for",
  "from",
  "had",
  "has",
  "have",
  "he",
  "her",
  "here",
  "him",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "may",
  "me",
  "might",
  "more",
  "most",
  "of",
  "on",
  "one",
  "or",
  "our",
  "out",
  "over",
  "she",
  "should",
  "so",
  "some",
  "such",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "to",
  "too",
  "up",
  "us",
  "very",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
  "about",
  "above",
  "after",
  "again",
  "all",
  "also",
  "am",
  "any",
  "because",
  "before",
  "between",
  "both",
  "during",
  "each",
  "few",
  "just",
  "no",
  "nor",
  "not",
  "now",
  "only",
  "other",
  "own",
  "same",
  "through",
  "under",
  "until",
  "using",
]);

function stem(word: string): string {
  let w = word;
  if (w.length > 3 && w.endsWith("'s")) w = w.slice(0, -2);
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("es")) return w.slice(0, -2);
  if (
    w.length > 3 &&
    w.endsWith("s") &&
    !w.endsWith("ss") &&
    !w.endsWith("us") &&
    !w.endsWith("is")
  ) {
    return w.slice(0, -1);
  }
  return w;
}

/** Tokenize for lexical search: lowercase unicode words, stopwords removed, light stemming. */
export function tokenize(text: string): string[] {
  const matches = text.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (matches === null) return [];
  const tokens: string[] = [];
  for (const raw of matches) {
    if (raw.length < 2 || STOP_WORDS.has(raw)) continue;
    const word = stem(raw);
    if (word.length >= 2) tokens.push(word);
  }
  return tokens;
}

interface Posting {
  readonly doc: number;
  readonly tf: number;
}

export interface Bm25Index {
  readonly index: DocumentIndex;
  readonly postings: ReadonlyMap<string, readonly Posting[]>;
  readonly lengths: readonly number[];
  readonly avgdl: number;
  readonly n: number;
  readonly chunkPos: ReadonlyMap<string, number>;
}

export function buildBm25(index: DocumentIndex): Bm25Index {
  const postings = new Map<string, Posting[]>();
  const lengths: number[] = [];
  const chunkPos = new Map<string, number>();
  index.chunks.forEach((chunk, doc) => {
    chunkPos.set(chunk.id, doc);
    const tf = new Map<string, number>();
    const bodyTokens = tokenize(chunk.text);
    for (const token of bodyTokens) tf.set(token, (tf.get(token) ?? 0) + 1);
    // Heading terms get extra weight so chapter/section topics rank higher.
    const titleTokens = tokenize(`${chunk.ref.chapterTitle} ${chunk.ref.section ?? ""}`);
    for (const token of titleTokens) tf.set(token, (tf.get(token) ?? 0) + 1.5);
    for (const [term, count] of tf) {
      let list = postings.get(term);
      if (list === undefined) {
        list = [];
        postings.set(term, list);
      }
      list.push({ doc, tf: count });
    }
    lengths.push(Math.max(1, bodyTokens.length));
  });
  const total = lengths.reduce((sum, len) => sum + len, 0);
  return {
    index,
    postings,
    lengths,
    avgdl: lengths.length > 0 ? total / lengths.length : 1,
    n: lengths.length,
    chunkPos,
  };
}

const bm25Cache = new Map<string, Bm25Index>();
const CACHE_LIMIT = 4;

export function getBm25(index: DocumentIndex): Bm25Index {
  const key = `${index.sourceId}:${index.contentHash}`;
  const cached = bm25Cache.get(key);
  if (cached !== undefined) {
    // refresh LRU position
    bm25Cache.delete(key);
    bm25Cache.set(key, cached);
    return cached;
  }
  const built = buildBm25(index);
  bm25Cache.set(key, built);
  while (bm25Cache.size > CACHE_LIMIT) {
    const oldest = bm25Cache.keys().next().value;
    if (oldest === undefined) break;
    bm25Cache.delete(oldest);
  }
  return built;
}

export function clearBm25Cache(): void {
  bm25Cache.clear();
}

function searchSingle(
  bm25: Bm25Index,
  queryTerms: readonly string[],
  topK: number,
): { chunk: DocumentIndex["chunks"][number]; pos: number; score: number }[] {
  if (queryTerms.length === 0 || bm25.n === 0) return [];
  const k1 = 1.2;
  const b = 0.75;
  const scores = new Map<number, number>();
  // Query terms from concept expansion may repeat; repetition is the boost weight.
  const weights = new Map<string, number>();
  for (const term of queryTerms) weights.set(term, (weights.get(term) ?? 0) + 1);
  for (const [term, weight] of weights) {
    const list = bm25.postings.get(term);
    if (list === undefined || list.length === 0) continue;
    const df = list.length;
    const idf = Math.log(1 + (bm25.n - df + 0.5) / (df + 0.5));
    for (const { doc, tf } of list) {
      const dl = bm25.lengths[doc] ?? 1;
      const denom = tf + k1 * (1 - b + (b * dl) / bm25.avgdl);
      const add = (weight * idf * (tf * (k1 + 1))) / denom;
      scores.set(doc, (scores.get(doc) ?? 0) + add);
    }
  }
  const results: { chunk: DocumentIndex["chunks"][number]; pos: number; score: number }[] = [];
  for (const [pos, score] of scores) {
    const chunk = bm25.index.chunks[pos];
    if (chunk !== undefined) results.push({ chunk, pos, score });
  }
  results.sort((a, b2) => b2.score - a.score);
  return results.slice(0, topK);
}

function expandQueryTerms(query: string, indexes: readonly DocumentIndex[]): string[] {
  const base = tokenize(query);
  if (base.length === 0) return base;
  const lower = query.toLowerCase();
  const extra: string[] = [];
  for (const index of indexes) {
    for (const chapter of index.chapters) {
      for (const concept of chapter.concepts ?? []) {
        const term = concept.term.toLowerCase().trim();
        if (term.length >= 3 && lower.includes(term)) {
          extra.push(...tokenize(concept.term));
        }
      }
    }
  }
  return extra.length === 0 ? base : [...base, ...extra];
}

interface Draft {
  sourceId: string;
  sourceTitle: string;
  ref: RetrievedPassage["ref"];
  text: string;
  score: number;
  firstPos: number;
  lastPos: number;
  chunkId: string;
  mergedChunkIds: string[];
}

/** Length (chars) of a suffix of `previousText` that overlaps a prefix of `nextText`. */
function overlapLength(previousText: string, nextText: string): number {
  const max = Math.min(200, previousText.length, nextText.length);
  for (let length = max; length >= 12; length -= 1) {
    if (previousText.endsWith(nextText.slice(0, length))) return length;
  }
  return 0;
}

export interface InternalRetrieveOptions {
  readonly limit?: number;
  readonly maxChars?: number;
  readonly sourceIds?: readonly string[];
}

const BROAD_QUERY_PATTERN =
  /\b(summar(?:y|ize|ise|izing|ising)|overview|main ideas?|key (?:ideas?|points?|takeaways?)|what(?:'s| is) (?:this|the|my) (?:book|document|source|file|guide|notes?|sources?|books?|documents?) about|outline|table of contents|tl;?dr)\b/i;

/** Questions that ask for a broad overview rather than a specific fact. */
export function isBroadQuery(query: string): boolean {
  return BROAD_QUERY_PATTERN.test(query);
}

function sameSection(a: RetrievedPassage["ref"], b: RetrievedPassage["ref"]): boolean {
  return (
    a.sourceId === b.sourceId &&
    a.chapter === b.chapter &&
    a.section === b.section &&
    a.page === b.page
  );
}

/** Sample chapter openings across sources so overview questions see real coverage. */
function buildOverviewPassages(
  indexes: readonly DocumentIndex[],
  limit: number,
  maxChars: number,
): RetrievedPassage[] {
  const perSource = Math.max(1, Math.ceil(limit / Math.max(1, indexes.length)));
  const picksBySource: DocumentIndex["chunks"][number][][] = [];
  for (const index of indexes) {
    const byId = new Map(index.chunks.map((chunk) => [chunk.id, chunk]));
    const picks: DocumentIndex["chunks"][number][] = [];
    const chapters = index.chapters;
    const step = Math.max(1, Math.ceil(chapters.length / perSource));
    for (let i = 0; i < chapters.length && picks.length < perSource; i += step) {
      const chapter = chapters[i];
      const firstChunkId = chapter?.sections.flatMap((section) => section.chunkIds)[0];
      const chunk =
        (firstChunkId !== undefined ? byId.get(firstChunkId) : undefined) ?? index.chunks[0];
      if (chunk !== undefined) picks.push(chunk);
    }
    if (picks.length === 0 && index.chunks[0] !== undefined) picks.push(index.chunks[0]);
    picksBySource.push(picks);
  }
  const passages: RetrievedPassage[] = [];
  let usedChars = 0;
  let round = 0;
  while (passages.length < limit && usedChars < maxChars) {
    let added = false;
    for (const picks of picksBySource) {
      const chunk = picks[round];
      if (chunk === undefined) continue;
      added = true;
      const remaining = maxChars - usedChars;
      if (remaining <= 80) break;
      let text = chunk.text;
      if (text.length > remaining) text = `${text.slice(0, remaining - 1).trimEnd()}…`;
      usedChars += text.length;
      passages.push({
        text,
        ref: chunk.ref,
        score: 1,
        sourceId: chunk.ref.sourceId,
        chunkId: chunk.id,
      });
      if (passages.length >= limit || usedChars >= maxChars) break;
    }
    if (!added) break;
    round += 1;
  }
  return passages;
}

/**
 * Rank passages across one or more indexes, merge adjacent chunks from the same
 * section, and cap the total text to a token-friendly budget.
 */
export function retrieveFromIndexes(
  indexes: readonly DocumentIndex[],
  query: string,
  options: InternalRetrieveOptions = {},
): RetrievedPassage[] {
  const allowed = options.sourceIds !== undefined ? new Set(options.sourceIds) : null;
  const active = indexes.filter((index) => (allowed === null ? true : allowed.has(index.sourceId)));
  if (active.length === 0) return [];
  const maxChars = options.maxChars ?? INDEX_LIMITS.retrieveMaxChars;
  const limit = options.limit ?? INDEX_LIMITS.retrieveLimit;
  if (isBroadQuery(query)) {
    const overview = buildOverviewPassages(active, limit, maxChars);
    if (overview.length > 0) return overview;
  }
  const terms = expandQueryTerms(query, active);
  if (terms.length === 0) return [];

  const candidates: {
    chunk: DocumentIndex["chunks"][number];
    pos: number;
    score: number;
    bm25: Bm25Index;
  }[] = [];
  for (const index of active) {
    const bm25 = getBm25(index);
    const top = searchSingle(bm25, terms, Math.max(limit * 2, 8));
    for (const hit of top) candidates.push({ ...hit, bm25 });
  }
  candidates.sort((a, b) => b.score - a.score);

  const drafts: Draft[] = [];
  let usedChars = 0;
  for (const candidate of candidates) {
    if (usedChars >= maxChars) break;
    const { chunk, pos, score } = candidate;
    const sourceId = chunk.ref.sourceId;
    const neighbor = drafts.find(
      (draft) =>
        draft.sourceId === sourceId &&
        sameSection(draft.ref, chunk.ref) &&
        (draft.lastPos === pos - 1 || draft.firstPos === pos + 1),
    );
    const remaining = maxChars - usedChars;
    if (neighbor !== undefined) {
      // Avoid paying tokens twice for the overlap the builder prefixes onto
      // each chunk, and join adjacent passages from the same source.
      const append = neighbor.lastPos === pos - 1;
      let addition: string;
      if (append) {
        const overlap = overlapLength(neighbor.text, chunk.text);
        addition = chunk.text.slice(overlap).trimStart();
      } else {
        const overlap = overlapLength(chunk.text, neighbor.text);
        addition = chunk.text.slice(0, chunk.text.length - overlap).trimEnd();
      }
      if (addition === "") continue;
      let truncated = false;
      if (addition.length > remaining) {
        if (remaining <= 80) break;
        truncated = true;
        addition = append
          ? `${addition.slice(0, remaining - 1).trimEnd()}…`
          : `…${addition.slice(addition.length - (remaining - 1)).trimStart()}`;
      }
      if (append) {
        neighbor.text = `${neighbor.text} ${addition}`;
        neighbor.lastPos = pos;
      } else {
        neighbor.text = `${addition} ${neighbor.text}`;
        neighbor.firstPos = pos;
      }
      neighbor.mergedChunkIds.push(chunk.id);
      neighbor.score += score * 0.35;
      usedChars += addition.length;
      if (truncated) break;
      continue;
    }
    // Once the passage limit is reached only merges into existing drafts are useful.
    if (drafts.length >= limit) continue;
    if (remaining <= 80) break;
    let text = chunk.text;
    let truncated = false;
    if (text.length > remaining) {
      text = `${text.slice(0, remaining - 1).trimEnd()}…`;
      truncated = true;
    }
    usedChars += text.length;
    drafts.push({
      sourceId,
      sourceTitle: chunk.ref.sourceTitle,
      ref: chunk.ref,
      text,
      score,
      firstPos: pos,
      lastPos: pos,
      chunkId: chunk.id,
      mergedChunkIds: [chunk.id],
    });
    if (truncated) break;
  }

  return mergeAdjacentDrafts(drafts)
    .map((draft) => ({
      text: draft.text,
      ref: draft.ref,
      score: Math.round(draft.score * 1000) / 1000,
      sourceId: draft.sourceId,
      chunkId: draft.chunkId,
    }))
    .sort((a, b) => b.score - a.score);
}

/**
 * Out-of-order BM25 scores can leave adjacent chunks in separate drafts when a
 * later candidate bridges them. Merge those ranges too so overlapping text is
 * deduplicated and token budgets are not wasted on duplicate passages.
 */
function mergeAdjacentDrafts(drafts: readonly Draft[]): Draft[] {
  const merged: Draft[] = [];
  for (const draft of drafts) {
    const neighbor = merged.find(
      (entry) =>
        entry.sourceId === draft.sourceId &&
        sameSection(entry.ref, draft.ref) &&
        (entry.lastPos === draft.firstPos - 1 || entry.firstPos === draft.lastPos + 1),
    );
    if (neighbor === undefined) {
      merged.push({
        ...draft,
        mergedChunkIds: [...draft.mergedChunkIds],
      });
      continue;
    }
    const append = neighbor.lastPos === draft.firstPos - 1;
    if (append) {
      const overlap = overlapLength(neighbor.text, draft.text);
      const addition = draft.text.slice(overlap).trimStart();
      if (addition !== "") neighbor.text = `${neighbor.text} ${addition}`;
      neighbor.lastPos = Math.max(neighbor.lastPos, draft.lastPos);
    } else {
      const overlap = overlapLength(draft.text, neighbor.text);
      const addition = draft.text.slice(0, draft.text.length - overlap).trimEnd();
      if (addition !== "") neighbor.text = `${addition} ${neighbor.text}`;
      neighbor.firstPos = Math.min(neighbor.firstPos, draft.firstPos);
    }
    neighbor.mergedChunkIds.push(...draft.mergedChunkIds);
    neighbor.score += draft.score * 0.35;
  }
  return merged;
}
