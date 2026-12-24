import { deleteMemory, listMemories, putMemory } from "../store";
import { tokenize } from "../native/retrieve";
import type {
  ContextConfig,
  ContextEngine,
  EngineCounters,
  MemoryInput,
  MemoryItem,
  MemoryKind,
  MemoryQueryOptions,
  MemoryScope,
  RetrievedPassage,
  RetrieveOptions,
  SourceRef,
} from "../types";
import { newId } from "../util";
import {
  MekoError,
  mcpCall,
  parseContextSearch,
  parseHitMetadata,
  parseMemoryAddedId,
  parseMemoryHits,
  parseXrefFromText,
  uploadIndexToMeko,
  type MekoClientConfig,
  type MekoHit,
} from "./client";
import type { DocumentIndex } from "../types";

const SCOPES: readonly MemoryScope[] = ["book", "session", "user"];
const KINDS: readonly MemoryKind[] = ["evidence", "answer", "finding", "learning", "note"];

function toClientConfig(config: ContextConfig): MekoClientConfig {
  return {
    apiKey: config.mekoApiKey,
    datapackId: config.mekoDatapackId,
    proxyBase: config.mekoProxyUrl,
  };
}

function conversationStorageKey(profileId: string): string {
  return `xolio-meko-conversation-${profileId}`;
}

function createUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function loadConversationId(profileId: string): string {
  const key = conversationStorageKey(profileId);
  try {
    if (typeof window !== "undefined") {
      const existing = window.localStorage.getItem(key);
      if (existing !== null && existing.trim() !== "") return existing.trim();
      const created = createUuid();
      window.localStorage.setItem(key, created);
      return created;
    }
  } catch {
    // storage unavailable — use an ephemeral conversation id
  }
  return createUuid();
}

function parseRefs(value: unknown): SourceRef[] {
  if (!Array.isArray(value)) return [];
  const refs: SourceRef[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const record = raw as Record<string, unknown>;
    if (typeof record["sourceId"] !== "string" || typeof record["label"] !== "string") continue;
    refs.push({
      sourceId: record["sourceId"],
      sourceTitle: typeof record["sourceTitle"] === "string" ? record["sourceTitle"] : "Source",
      chapter: typeof record["chapter"] === "number" ? record["chapter"] : 0,
      chapterTitle: typeof record["chapterTitle"] === "string" ? record["chapterTitle"] : "Context",
      ...(typeof record["section"] === "string" ? { section: record["section"] } : {}),
      ...(typeof record["page"] === "number" ? { page: record["page"] } : {}),
      label: record["label"],
    });
  }
  return refs;
}

function memoryRefFromScope(scope: MemoryScope, meta: Record<string, unknown>): SourceRef {
  const sourceId = typeof meta["sourceId"] === "string" ? meta["sourceId"] : "memory";
  const sourceTitle =
    typeof meta["sourceTitle"] === "string" ? meta["sourceTitle"] : "Shared memory";
  const chapterTitle =
    scope === "book" ? "Book memory" : scope === "session" ? "Session memory" : "User learning";
  return {
    sourceId,
    sourceTitle,
    chapter: 0,
    chapterTitle,
    label: `Memory · ${chapterTitle}`,
  };
}

function kbPassageFromHit(hit: MekoHit): RetrievedPassage | null {
  const parsed = parseXrefFromText(hit.text);
  const meta = parseHitMetadata(hit);
  const text = parsed.cleanText;
  if (text.trim() === "") return null;
  if (parsed.ref !== undefined) {
    return {
      text,
      ref: parsed.ref,
      score: hit.score,
      sourceId: parsed.ref.sourceId,
      ...(hit.id !== undefined ? { chunkId: hit.id } : {}),
    };
  }
  const sourceId =
    typeof meta["sourceId"] === "string"
      ? meta["sourceId"]
      : typeof meta["source_id"] === "string"
        ? meta["source_id"]
        : "meko";
  const sourceTitle =
    typeof meta["sourceTitle"] === "string"
      ? meta["sourceTitle"]
      : typeof meta["filename"] === "string"
        ? meta["filename"]
        : typeof meta["document_name"] === "string"
          ? meta["document_name"]
          : "Meko knowledge base";
  const chapter =
    typeof meta["chapter"] === "number"
      ? meta["chapter"]
      : typeof meta["chapter_index"] === "number"
        ? meta["chapter_index"]
        : 0;
  const chapterTitle =
    typeof meta["chapterTitle"] === "string"
      ? meta["chapterTitle"]
      : typeof meta["section"] === "string"
        ? meta["section"]
        : sourceTitle;
  const page =
    typeof meta["page"] === "number"
      ? meta["page"]
      : typeof meta["page_number"] === "number"
        ? meta["page_number"]
        : undefined;
  const section = typeof meta["section"] === "string" ? meta["section"] : undefined;
  const label =
    typeof meta["label"] === "string"
      ? meta["label"]
      : page !== undefined
        ? `Ch. ${chapter} · p. ${page}`
        : chapter > 0
          ? `Ch. ${chapter}`
          : sourceTitle;
  const ref: SourceRef = {
    sourceId: sourceId === "" ? "meko" : sourceId,
    sourceTitle,
    chapter,
    chapterTitle,
    ...(section !== undefined ? { section } : {}),
    ...(page !== undefined ? { page } : {}),
    label,
  };
  return {
    text,
    ref,
    score: hit.score,
    sourceId: ref.sourceId,
    ...(hit.id !== undefined ? { chunkId: hit.id } : {}),
  };
}

/**
 * Meko context engine: retrieval and shared memory use Meko's context engine
 * through same-origin proxy routes. Local IndexedDB keeps a mirror of memories
 * for inspection and deletion.
 */
export class MekoEngine implements ContextEngine {
  readonly kind = "meko" as const;
  private readonly config: MekoClientConfig;
  private readonly agentId: string;
  private readonly conversationId: string;
  private remoteCallCount = 0;
  private searchCallCount = 0;
  private readonly recallCache = new Map<string, { at: number; items: MemoryItem[] }>();

  constructor(config: ContextConfig) {
    this.config = toClientConfig(config);
    const profile = config.profileId.trim() === "" ? "local" : config.profileId.trim();
    this.agentId = `xolio:${profile}`;
    this.conversationId = loadConversationId(profile);
  }

  counters(): EngineCounters {
    return { remoteCalls: this.remoteCallCount, searchCalls: this.searchCallCount };
  }

  resetCounters(): void {
    this.remoteCallCount = 0;
    this.searchCallCount = 0;
  }

  private requireDatapack(): string {
    const datapackId = this.config.datapackId.trim();
    if (datapackId === "") {
      throw new MekoError(
        "Meko needs a datapack ID for knowledge-base and memory calls. Add one in Lab Settings (or create a datapack in the Meko portal).",
        { code: "NO_DATAPACK" },
      );
    }
    return datapackId;
  }

  private async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    this.remoteCallCount += 1;
    return mcpCall(this.config, name, args);
  }

  async retrieve(query: string, opts: RetrieveOptions = {}): Promise<RetrievedPassage[]> {
    const datapackId = this.requireDatapack();
    this.searchCallCount += 1;
    const requestedLimit = opts.limit ?? 6;
    const payload = await this.callTool("context_search", {
      query,
      conversation_id: this.conversationId,
      agent_id: this.agentId,
      datapack_id: datapackId,
      limit: Math.max(requestedLimit * 2, 8),
    });
    const parsed = parseContextSearch(payload);
    const maxChars = opts.maxChars ?? 6000;
    const allowed = opts.sourceIds !== undefined ? new Set(opts.sourceIds) : null;
    const passages: RetrievedPassage[] = [];

    for (const hit of parsed.knowledgeBase) {
      const passage = kbPassageFromHit(hit);
      if (passage === null) continue;
      if (allowed !== null && !allowed.has(passage.sourceId)) continue;
      passages.push(passage);
    }

    // Resolve memory hits with the local mirror first so display text and
    // source references stay trustworthy, then fall back to remote metadata.
    const mirrored = await listMemories();
    const mirrorByRemote = new Map<string, MemoryItem>();
    for (const item of mirrored) {
      if (item.remoteId !== undefined && item.remoteId !== "")
        mirrorByRemote.set(item.remoteId, item);
    }
    for (const hit of parsed.memory) {
      const mirror = hit.id !== undefined ? mirrorByRemote.get(hit.id) : undefined;
      if (mirror !== undefined) {
        if (allowed !== null && mirror.sourceId !== undefined && !allowed.has(mirror.sourceId)) {
          continue;
        }
        const ref = mirror.refs?.[0] ?? memoryRefFromScope(mirror.scope, {});
        passages.push({
          text: mirror.text,
          ref,
          score: hit.score,
          sourceId: ref.sourceId,
          ...(hit.id !== undefined ? { memoryId: hit.id } : {}),
        });
        continue;
      }
      const meta = parseHitMetadata(hit);
      const rawScope = meta["scope"];
      const scope: MemoryScope =
        typeof rawScope === "string" && (SCOPES as readonly string[]).includes(rawScope)
          ? (rawScope as MemoryScope)
          : "user";
      const sourceId = typeof meta["sourceId"] === "string" ? meta["sourceId"] : undefined;
      if (allowed !== null && sourceId !== undefined && !allowed.has(sourceId)) continue;
      const refs = parseRefs(meta["refs"]);
      const ref = refs[0] ?? memoryRefFromScope(scope, meta);
      const text = parseXrefFromText(hit.text).cleanText;
      if (text.trim() === "") continue;
      passages.push({
        text,
        ref,
        score: hit.score,
        sourceId: ref.sourceId,
        ...(hit.id !== undefined ? { memoryId: hit.id } : {}),
      });
    }

    passages.sort((a, b) => b.score - a.score);
    const result: RetrievedPassage[] = [];
    let chars = 0;
    for (const passage of passages) {
      if (result.length >= requestedLimit) break;
      if (chars >= maxChars) break;
      const remaining = maxChars - chars;
      let text = passage.text;
      if (text.length > remaining) {
        if (remaining < 80) break;
        text = `${text.slice(0, remaining - 1).trimEnd()}…`;
      }
      chars += text.length;
      result.push({ ...passage, text });
    }
    return result;
  }

  async remember(input: MemoryInput): Promise<MemoryItem> {
    const datapackId = this.requireDatapack();
    const metadata = {
      scope: input.scope,
      kind: input.kind,
      ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
      ...(input.agent !== undefined ? { agent: input.agent } : {}),
      ...(input.refs !== undefined ? { refs: [...input.refs] } : {}),
    };
    const payload = await this.callTool("memory_add", {
      text: input.text,
      conversation_id: this.conversationId,
      agent_id: this.agentId,
      datapack_id: datapackId,
      metadata: JSON.stringify(metadata),
    });
    const remoteId = parseMemoryAddedId(payload);
    const record: MemoryItem = {
      ...input,
      id: newId("mem"),
      createdAt: Date.now(),
      engine: "meko",
      ...(remoteId !== undefined ? { remoteId } : {}),
    };
    await putMemory(record);
    return record;
  }

  private async fetchRemoteMemories(query: string, requestedLimit: number): Promise<MemoryItem[]> {
    const cacheKey = query.trim().toLowerCase();
    const cached = this.recallCache.get(cacheKey);
    if (cached !== undefined && Date.now() - cached.at < 60_000) return cached.items;
    const datapackId = this.requireDatapack();
    this.searchCallCount += 1;
    const payload = await this.callTool("memory_search", {
      query,
      conversation_id: this.conversationId,
      agent_id: this.agentId,
      datapack_id: datapackId,
      limit: Math.max(requestedLimit, 12, 10),
    });
    const hits = parseMemoryHits(payload);
    if (hits.length === 0) {
      this.recallCache.set(cacheKey, { at: Date.now(), items: [] });
      return [];
    }
    const allLocal = await listMemories();
    const localByRemote = new Map<string, MemoryItem>();
    for (const item of allLocal) {
      if (item.remoteId !== undefined && item.remoteId !== "")
        localByRemote.set(item.remoteId, item);
    }
    const items: MemoryItem[] = [];
    for (const hit of hits) {
      const mirror = hit.id !== undefined ? localByRemote.get(hit.id) : undefined;
      if (mirror !== undefined) {
        items.push(mirror);
        continue;
      }
      const meta = parseHitMetadata(hit);
      const rawScope = meta["scope"];
      const itemScope: MemoryScope =
        typeof rawScope === "string" && (SCOPES as readonly string[]).includes(rawScope)
          ? (rawScope as MemoryScope)
          : "user";
      const rawKind = meta["kind"];
      const kind: MemoryKind =
        typeof rawKind === "string" && (KINDS as readonly string[]).includes(rawKind)
          ? (rawKind as MemoryKind)
          : "note";
      const text = parseXrefFromText(hit.text).cleanText;
      if (text.trim() === "") continue;
      const refs = parseRefs(meta["refs"]);
      items.push({
        id: newId("mem"),
        scope: itemScope,
        text,
        kind,
        ...(typeof meta["sourceId"] === "string" ? { sourceId: meta["sourceId"] } : {}),
        ...(typeof meta["sessionId"] === "string" ? { sessionId: meta["sessionId"] } : {}),
        ...(typeof meta["agent"] === "string" && isAgentName(meta["agent"])
          ? { agent: meta["agent"] }
          : {}),
        createdAt: Date.now(),
        engine: "meko",
        ...(hit.id !== undefined ? { remoteId: hit.id } : {}),
        ...(refs.length > 0 ? { refs } : {}),
      });
    }
    this.recallCache.set(cacheKey, { at: Date.now(), items });
    return items;
  }

  async recall(
    scope: MemoryScope,
    query: string,
    opts: MemoryQueryOptions = {},
  ): Promise<MemoryItem[]> {
    const limit = opts.limit ?? 5;
    const matches = (item: MemoryItem): boolean => {
      if (item.scope !== scope) return false;
      if (opts.sourceId !== undefined && item.sourceId !== opts.sourceId) return false;
      if (opts.sessionId !== undefined && item.sessionId !== opts.sessionId) return false;
      return true;
    };
    const remoteItems = await this.fetchRemoteMemories(query, Math.max(limit * 3, 12));
    const allLocal = (await listMemories()).filter((item) => item.engine === "meko");
    const terms = new Set(tokenize(query));
    const now = Date.now();
    const localScored = allLocal
      .filter(matches)
      .map((item) => {
        const fresh =
          now - item.createdAt < 120_000 &&
          (opts.sessionId === undefined || item.sessionId === opts.sessionId);
        let overlap = 0;
        if (terms.size > 0) {
          const textTerms = new Set(tokenize(item.text));
          for (const term of terms) if (textTerms.has(term)) overlap += 1;
        }
        return { item, rank: (fresh ? 100 : 0) + overlap };
      })
      .filter((entry) => entry.rank > 0)
      .sort((a, b) => b.rank - a.rank || b.item.createdAt - a.item.createdAt);

    const results: MemoryItem[] = [];
    const seen = new Set<string>();
    const add = (item: MemoryItem): void => {
      const key = item.remoteId ?? item.id;
      if (seen.has(key)) return;
      seen.add(key);
      results.push(item);
    };
    // Freshly written memories come first so a finding saved seconds ago by
    // another agent is immediately shareable, even before remote indexing.
    for (const entry of localScored) {
      add(entry.item);
      if (results.length >= limit) return results.slice(0, limit);
    }
    for (const item of remoteItems) {
      if (!matches(item)) continue;
      add(item);
      if (results.length >= limit) break;
    }
    return results.slice(0, limit);
  }

  async list(scope: MemoryScope, opts: MemoryQueryOptions = {}): Promise<MemoryItem[]> {
    const items = await listMemories({
      scope,
      ...(opts.sourceId !== undefined ? { sourceId: opts.sourceId } : {}),
      ...(opts.sessionId !== undefined ? { sessionId: opts.sessionId } : {}),
    });
    return items.filter((item) => item.engine === "meko");
  }

  async forget(item: MemoryItem): Promise<void> {
    this.recallCache.clear();
    const datapackId = this.config.datapackId.trim();
    if (
      item.remoteId !== undefined &&
      item.remoteId !== "" &&
      datapackId !== "" &&
      this.config.apiKey.trim() !== ""
    ) {
      try {
        await this.callTool("memory_delete_by_id", {
          memory_id: item.remoteId,
          conversation_id: this.conversationId,
          agent_id: this.agentId,
          datapack_id: datapackId,
        });
      } catch (cause) {
        await deleteMemory(item.id);
        throw new MekoError(
          `Removed the local copy, but Meko could not delete the remote memory: ${
            cause instanceof Error ? cause.message : "unknown error"
          }`,
          { code: "REMOTE_DELETE_FAILED" },
        );
      }
    }
    await deleteMemory(item.id);
  }

  async prepareSource(index: DocumentIndex, onProgress?: (message: string) => void): Promise<void> {
    this.remoteCallCount += 1;
    await uploadIndexToMeko(this.config, index, onProgress);
  }
}

function isAgentName(value: string): value is NonNullable<MemoryItem["agent"]> {
  return value === "researcher" || value === "tutor" || value === "examiner" || value === "system";
}
