import { deleteMemory, listMemories, putMemory } from "../store";
import {
  INDEX_LIMITS,
  type ContextEngine,
  type EngineCounters,
  type MemoryInput,
  type MemoryItem,
  type MemoryQueryOptions,
  type MemoryScope,
  type RetrievedPassage,
  type RetrieveOptions,
} from "../types";
import { newId } from "../util";
import { retrieveFromIndexes, tokenize } from "./retrieve";
import type { DocumentIndex } from "../types";

export type IndexResolver = (sourceIds?: readonly string[]) => Promise<DocumentIndex[]>;

interface ScoredMemory {
  readonly item: MemoryItem;
  readonly score: number;
}

function scoreMemory(item: MemoryItem, terms: ReadonlySet<string>): number {
  const textTerms = tokenize(item.text);
  if (terms.size === 0) return 1;
  let hits = 0;
  const seen = new Set<string>();
  for (const term of textTerms) {
    if (terms.has(term) && !seen.has(term)) {
      seen.add(term);
      hits += 1;
    }
  }
  if (hits === 0) return 0;
  // Prefer concise memories that cover more of the query, with a tiny recency nudge.
  const coverage = hits / terms.size;
  const focus = hits / Math.sqrt(Math.max(1, textTerms.length));
  return coverage * 2 + focus;
}

/**
 * Native context engine: local lexical retrieval (BM25 with heading boosts) over
 * whole-book indexes and locally stored memories. No network calls, no tokens.
 */
export class NativeEngine implements ContextEngine {
  readonly kind = "native" as const;
  private readonly resolveIndexes: IndexResolver;
  private searchCalls = 0;

  constructor(resolveIndexes: IndexResolver) {
    this.resolveIndexes = resolveIndexes;
  }

  counters(): EngineCounters {
    return { remoteCalls: 0, searchCalls: this.searchCalls };
  }

  resetCounters(): void {
    this.searchCalls = 0;
  }

  async retrieve(query: string, opts: RetrieveOptions = {}): Promise<RetrievedPassage[]> {
    this.searchCalls += 1;
    const indexes = await this.resolveIndexes(opts.sourceIds);
    if (indexes.length === 0) return [];
    return retrieveFromIndexes(indexes, query, {
      ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
      ...(opts.maxChars !== undefined ? { maxChars: opts.maxChars } : {}),
      ...(opts.sourceIds !== undefined ? { sourceIds: opts.sourceIds } : {}),
    }).slice(0, opts.limit ?? INDEX_LIMITS.retrieveLimit);
  }

  async remember(input: MemoryInput): Promise<MemoryItem> {
    const existing = await listMemories({
      scope: input.scope,
      ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    });
    const duplicate = existing.find(
      (item) => item.text.trim() === input.text.trim() && item.kind === input.kind,
    );
    if (duplicate !== undefined) return duplicate;
    const record: MemoryItem = {
      ...input,
      id: newId("mem"),
      createdAt: Date.now(),
      engine: "native",
    };
    await putMemory(record);
    return record;
  }

  async recall(
    scope: MemoryScope,
    query: string,
    opts: MemoryQueryOptions = {},
  ): Promise<MemoryItem[]> {
    this.searchCalls += 1;
    const limit = opts.limit ?? 5;
    const items = await listMemories({
      scope,
      ...(opts.sourceId !== undefined ? { sourceId: opts.sourceId } : {}),
      ...(opts.sessionId !== undefined ? { sessionId: opts.sessionId } : {}),
    });
    if (items.length === 0) return [];
    const terms = new Set(tokenize(query));
    if (terms.size === 0) return items.slice(0, limit);
    return items
      .map((item): ScoredMemory => ({ item, score: scoreMemory(item, terms) }))
      .filter((scored) => scored.score > 0)
      .sort((a, b) => b.score - a.score || b.item.createdAt - a.item.createdAt)
      .slice(0, limit)
      .map((scored) => scored.item);
  }

  list(scope: MemoryScope, opts: MemoryQueryOptions = {}): Promise<MemoryItem[]> {
    return listMemories({
      scope,
      ...(opts.sourceId !== undefined ? { sourceId: opts.sourceId } : {}),
      ...(opts.sessionId !== undefined ? { sessionId: opts.sessionId } : {}),
    });
  }

  async forget(item: MemoryItem): Promise<void> {
    await deleteMemory(item.id);
  }
}
