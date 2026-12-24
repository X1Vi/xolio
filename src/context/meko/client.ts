import { sha256Hex } from "../extract";
import type { DocumentIndex, SourceRef } from "../types";
import { sleep } from "../util";

export interface MekoClientConfig {
  readonly apiKey: string;
  readonly datapackId: string;
  /** Optional origin hosting `/api/context/meko/*`. Empty means same origin. */
  readonly proxyBase?: string;
}

export class MekoError extends Error {
  readonly code: string | undefined;
  readonly status: number | undefined;

  constructor(message: string, options: { code?: string; status?: number } = {}) {
    super(message);
    this.name = "MekoError";
    this.code = options.code;
    this.status = options.status;
  }
}

function trimBase(base: string | undefined): string {
  return (base ?? "").trim().replace(/\/+$/, "");
}

export function restBaseUrl(config: MekoClientConfig): string {
  return `${trimBase(config.proxyBase)}/api/context/meko/rest`;
}

export function mcpUrl(config: MekoClientConfig): string {
  return `${trimBase(config.proxyBase)}/api/context/meko/mcp`;
}

export function uploadProxyUrl(config: MekoClientConfig): string {
  return `${trimBase(config.proxyBase)}/api/context/meko/upload`;
}

function authHeaders(config: MekoClientConfig): Record<string, string> {
  if (config.apiKey.trim() === "") {
    throw new MekoError("Add a Meko API key in Lab Settings first.", { code: "NO_KEY" });
  }
  return { Authorization: `Bearer ${config.apiKey.trim()}` };
}

function parseErrorBody(text: string): { code?: string; message?: string } {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const error = parsed["error"];
    if (typeof error === "string") {
      return {
        ...(typeof parsed["code"] === "string" ? { code: parsed["code"] } : {}),
        message: typeof parsed["detail"] === "string" ? `${error}: ${parsed["detail"]}` : error,
      };
    }
    if (typeof error === "object" && error !== null) {
      const record = error as Record<string, unknown>;
      return {
        ...(typeof record["code"] === "string" ? { code: record["code"] } : {}),
        message:
          typeof record["message"] === "string"
            ? record["message"]
            : typeof record["detail"] === "string"
              ? record["detail"]
              : text.slice(0, 300),
      };
    }
    if (typeof parsed["message"] === "string") return { message: parsed["message"] };
    if (typeof parsed["detail"] === "string") return { message: parsed["detail"] };
  } catch {
    // not JSON
  }
  return { message: text.trim().slice(0, 300) || "Meko request failed." };
}

async function restRequest<T>(
  config: MekoClientConfig,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    ...authHeaders(config),
    Accept: "application/json",
    ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
  };
  let response: Response;
  try {
    response = await fetch(`${restBaseUrl(config)}${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
    });
  } catch (cause) {
    throw new MekoError(
      `Could not reach Meko: ${cause instanceof Error ? cause.message : "network error"}`,
      { code: "NETWORK" },
    );
  }
  const text = await response.text();
  let parsed: Record<string, unknown> | null;
  try {
    parsed = text === "" ? null : (JSON.parse(text) as Record<string, unknown>);
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const info = parseErrorBody(text);
    throw new MekoError(info.message ?? `Meko returned ${response.status}.`, {
      ...(info.code !== undefined ? { code: info.code } : {}),
      status: response.status,
    });
  }
  const errorValue = parsed?.["error"];
  if (errorValue !== undefined && errorValue !== null) {
    const info = parseErrorBody(text);
    throw new MekoError(info.message ?? "Meko request failed.", {
      ...(info.code !== undefined ? { code: info.code } : {}),
    });
  }
  return (parsed?.["data"] ?? parsed) as T;
}

export interface MekoDatapack {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
}

/**
 * Meko's REST API names these fields `datapack_id` / `datapack_name` on list
 * responses and `datapack_id` / `name` on creation. Older mocks used `id`.
 */
export function parseDatapack(raw: unknown): MekoDatapack | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const id = firstString(record, ["datapack_id", "id"]);
  if (id === undefined) return null;
  const name = firstString(record, ["datapack_name", "name"]);
  const description = firstString(record, ["description"]);
  return {
    id,
    ...(name !== undefined ? { name } : {}),
    ...(description !== undefined ? { description } : {}),
  };
}

export async function listDatapacks(config: MekoClientConfig): Promise<MekoDatapack[]> {
  const data = await restRequest<{ items?: unknown[]; datapacks?: unknown[] } | unknown[]>(
    config,
    "/datapacks?limit=100",
  );
  const items = Array.isArray(data) ? data : (data.items ?? data.datapacks ?? []);
  return items
    .map(parseDatapack)
    .filter((item): item is MekoDatapack => item !== null);
}

export async function createDatapack(
  config: MekoClientConfig,
  name: string,
  description: string,
  accountId = "",
): Promise<MekoDatapack> {
  const userId = accountId.trim();
  const data = await restRequest<unknown>(config, "/datapacks", {
    method: "POST",
    body: JSON.stringify({ name, description, ...(userId !== "" ? { user_id: userId } : {}) }),
  });
  const created = parseDatapack(data);
  if (created === null) {
    throw new MekoError("Meko created a datapack but did not return its ID.", {
      code: "BAD_RESPONSE",
    });
  }
  return created;
}

// ── MCP (Streamable HTTP, stateless JSON-RPC) ──────────────────────────────

let rpcId = 0;

interface JsonRpcResponse {
  readonly jsonrpc?: string;
  readonly id?: number | string | null;
  readonly result?: {
    readonly content?: readonly { readonly type?: string; readonly text?: string }[];
    readonly structuredContent?: unknown;
    readonly isError?: boolean;
  };
  readonly error?: { readonly code?: number; readonly message?: string };
}

function parseJsonRpcMessages(text: string): JsonRpcResponse[] {
  const trimmed = text.trim();
  if (trimmed === "") return [];
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as JsonRpcResponse | JsonRpcResponse[];
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      // fall through to SSE parsing
    }
  }
  const messages: JsonRpcResponse[] = [];
  for (const event of trimmed.split(/\n\n+/)) {
    const data = event
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n")
      .trim();
    if (data === "") continue;
    try {
      const parsed = JSON.parse(data) as JsonRpcResponse | JsonRpcResponse[];
      if (Array.isArray(parsed)) messages.push(...parsed);
      else messages.push(parsed);
    } catch {
      // skip malformed event
    }
  }
  return messages;
}

/**
 * Meko's MCP server can wrap tool output as `structuredContent: { result: "<json>" }`.
 * Unwrap single-key `result` envelopes and JSON strings so callers get the
 * documented payload (`{ results: ... }`, `{ results: [...] }`, etc.) for both
 * Meko Cloud and local Meko.
 */
export function unwrapMcpPayload(value: unknown): unknown {
  let current = value;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current === "string") {
      const trimmed = current.trim();
      if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) return current;
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed === current) return current;
        current = parsed;
        continue;
      } catch {
        return current;
      }
    }
    if (typeof current === "object" && current !== null && !Array.isArray(current)) {
      const record = current as Record<string, unknown>;
      const keys = Object.keys(record);
      if (keys.length === 1 && keys[0] === "result" && record["result"] !== undefined) {
        current = record["result"];
        continue;
      }
    }
    return current;
  }
  return current;
}

/** Call one Meko MCP tool and return its decoded payload. */
export async function mcpCall(
  config: MekoClientConfig,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const headers: Record<string, string> = {
    ...authHeaders(config),
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  rpcId += 1;
  const id = rpcId;
  let response: Response;
  try {
    response = await fetch(mcpUrl(config), {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (cause) {
    throw new MekoError(
      `Could not reach Meko: ${cause instanceof Error ? cause.message : "network error"}`,
      { code: "NETWORK" },
    );
  }
  const text = await response.text();
  if (!response.ok) {
    const info = parseErrorBody(text);
    throw new MekoError(info.message ?? `Meko MCP returned ${response.status}.`, {
      ...(info.code !== undefined ? { code: info.code } : {}),
      status: response.status,
    });
  }
  const messages = parseJsonRpcMessages(text);
  const message =
    messages.find((candidate) => candidate.id === id) ??
    messages.find((candidate) => candidate.result !== undefined || candidate.error !== undefined) ??
    messages[0];
  if (message === undefined) {
    throw new MekoError("Meko returned an empty response.");
  }
  if (message.error !== undefined) {
    throw new MekoError(message.error.message ?? "Meko MCP error.", {
      ...(message.error.code !== undefined ? { code: String(message.error.code) } : {}),
    });
  }
  const result = message.result;
  if (result === undefined) throw new MekoError("Meko returned no tool result.");
  const contentText = (result.content ?? [])
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
  let payload: unknown = result.structuredContent;
  if (payload === undefined && contentText !== "") {
    try {
      payload = JSON.parse(contentText);
    } catch {
      payload = contentText;
    }
  }
  payload = unwrapMcpPayload(payload);
  if (typeof payload === "object" && payload !== null && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (typeof record["error"] === "string") {
      const detail = typeof record["detail"] === "string" ? `: ${record["detail"]}` : "";
      throw new MekoError(`${record["error"]}${detail}`, { code: "TOOL_ERROR" });
    }
  }
  if (result.isError === true) {
    throw new MekoError(
      typeof payload === "string" ? payload : contentText || "Meko tool failed.",
      { code: "TOOL_ERROR" },
    );
  }
  return payload;
}

// ── Knowledge-base upload ──────────────────────────────────────────────────

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug === "" ? "xolio-source" : slug;
}

/** Serialize an index as markdown chunks carrying machine-readable refs. */
export function indexToMarkdownBundle(index: DocumentIndex): string {
  const lines: string[] = [
    `# ${index.title}`,
    "",
    `<!-- Xolio 2.0 context bundle · ${index.format} · ${index.chapters.length} chapters · ${index.chunks.length} passages -->`,
    "",
  ];
  let currentChapter = -1;
  let currentSection = "";
  for (const chunk of index.chunks) {
    if (chunk.ref.chapter !== currentChapter) {
      currentChapter = chunk.ref.chapter;
      lines.push("", `## Chapter ${currentChapter}: ${chunk.ref.chapterTitle}`, "");
      currentSection = "";
    }
    if ((chunk.ref.section ?? "") !== currentSection) {
      currentSection = chunk.ref.section ?? "";
      if (currentSection !== "") lines.push(`### ${currentSection}`, "");
    }
    const ref = {
      s: chunk.ref.sourceId,
      st: chunk.ref.sourceTitle,
      c: chunk.ref.chapter,
      ct: chunk.ref.chapterTitle,
      ...(chunk.ref.section !== undefined ? { sec: chunk.ref.section } : {}),
      ...(chunk.ref.page !== undefined ? { p: chunk.ref.page } : {}),
      l: chunk.ref.label,
    };
    lines.push(`[XREF]${JSON.stringify(ref)}[/XREF]`, chunk.text, "");
  }
  return lines.join("\n");
}

export interface MekoUploadResult {
  readonly documentKey: string;
  readonly filename: string;
  readonly alreadyUploaded: boolean;
  readonly state: string;
}

interface UploadUrlResponse {
  readonly url: string;
  readonly key: string;
  readonly already_uploaded?: boolean;
  readonly status_url?: string;
  readonly fields?: Record<string, string>;
}

function absolutizeStatusUrl(config: MekoClientConfig, statusUrl: string): string {
  const proxy = restBaseUrl(config);
  if (statusUrl.startsWith("/api/v1/")) {
    return `${proxy}${statusUrl.slice("/api/v1".length)}`;
  }
  // Meko returns absolute status URLs for both Cloud and local installs. Route
  // them through the same-origin proxy so browser CORS and key handling match
  // every other REST call.
  try {
    const parsed = new URL(statusUrl);
    if (parsed.pathname.startsWith("/api/v1/")) {
      return `${proxy}${parsed.pathname.slice("/api/v1".length)}${parsed.search}`;
    }
  } catch {
    // Not an absolute URL; return as-is below.
  }
  return statusUrl;
}

async function pollUploadStatus(
  config: MekoClientConfig,
  statusUrl: string,
  onProgress?: (message: string) => void,
): Promise<string> {
  const deadline = Date.now() + 180_000;
  let attempts = 0;
  while (Date.now() < deadline) {
    attempts += 1;
    const headers = { ...authHeaders(config), Accept: "application/json" };
    const response = await fetch(absolutizeStatusUrl(config, statusUrl), { headers });
    const text = await response.text();
    let parsed: Record<string, unknown> | null;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const info = parseErrorBody(text);
      throw new MekoError(info.message ?? `Meko status returned ${response.status}.`, {
        status: response.status,
        ...(info.code !== undefined ? { code: info.code } : {}),
      });
    }
    const data = (parsed?.["data"] ?? parsed) as Record<string, unknown> | null;
    const state =
      typeof data?.["state"] === "string"
        ? data["state"]
        : typeof data?.["document_status"] === "string"
          ? data["document_status"]
          : "unknown";
    const message = typeof data?.["message"] === "string" ? data["message"] : "";
    if (state === "completed" || state === "complete" || state === "ready" || state === "indexed") {
      return state;
    }
    if (state === "failed" || state === "abandoned" || state === "error") {
      throw new MekoError(
        `Meko could not index the uploaded file (${state})${message !== "" ? `: ${message}` : "."}`,
        { code: "UPLOAD_FAILED" },
      );
    }
    onProgress?.(`Meko ${state}${message !== "" ? ` — ${message}` : ""} (check ${attempts})`);
    await sleep(attempts < 5 ? 1_500 : 3_000);
  }
  throw new MekoError("Timed out waiting for Meko to finish indexing the upload.");
}

export const MEKO_FREE_FILE_LIMIT_BYTES = 5 * 1024 * 1024;

export async function uploadIndexToMeko(
  config: MekoClientConfig,
  index: DocumentIndex,
  onProgress?: (message: string) => void,
): Promise<MekoUploadResult> {
  if (config.datapackId.trim() === "") {
    throw new MekoError("Add a Meko datapack ID in Lab Settings before uploading a source.", {
      code: "NO_DATAPACK",
    });
  }
  const datapackId = config.datapackId.trim();
  onProgress?.("Preparing knowledge-base markdown bundle…");
  const markdown = indexToMarkdownBundle(index);
  const bytes = new TextEncoder().encode(markdown);
  if (bytes.byteLength > MEKO_FREE_FILE_LIMIT_BYTES) {
    throw new MekoError(
      `The indexed bundle is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB, above Meko Free's 5 MB per-file limit. Index a shorter source or split it into smaller documents.`,
      { code: "FILE_TOO_LARGE" },
    );
  }
  const contentHash = await sha256Hex(bytes);
  const filename = `${slugify(index.title)}-${index.sourceId.slice(0, 8).replace(/[^a-z0-9]/gi, "") || "src"}.md`;

  onProgress?.("Requesting a Meko upload URL…");
  const ticket = await restRequest<UploadUrlResponse>(
    config,
    `/datapacks/${encodeURIComponent(datapackId)}/knowledge-bases/upload-url`,
    {
      method: "POST",
      body: JSON.stringify({
        filename,
        size: bytes.byteLength,
        content_hash: contentHash,
        client: "xolio",
      }),
    },
  );
  if (typeof ticket.key !== "string" || ticket.key === "") {
    throw new MekoError("Meko did not return an upload key.");
  }

  const alreadyUploaded = ticket.already_uploaded === true || ticket.url === "";
  if (!alreadyUploaded) {
    onProgress?.(`Uploading ${filename} to Meko storage…`);
    const form = new FormData();
    for (const [key, value] of Object.entries(ticket.fields ?? {})) {
      form.append(key, value);
    }
    form.append("file", new Blob([bytes], { type: "text/markdown" }), filename);
    const target = `${uploadProxyUrl(config)}?target=${encodeURIComponent(ticket.url)}`;
    let uploadResponse: Response;
    try {
      uploadResponse = await fetch(target, { method: "POST", body: form });
    } catch (cause) {
      throw new MekoError(
        `Upload to Meko storage failed: ${cause instanceof Error ? cause.message : "network error"}`,
        { code: "UPLOAD_NETWORK" },
      );
    }
    if (!uploadResponse.ok) {
      const text = await uploadResponse.text();
      const info = parseErrorBody(text);
      throw new MekoError(
        `Meko storage rejected the upload (${uploadResponse.status}): ${info.message ?? "unknown error"}`,
        { code: "UPLOAD_FAILED", status: uploadResponse.status },
      );
    }
  }

  let state = alreadyUploaded ? "completed" : "awaiting_upload";
  if (typeof ticket.status_url === "string" && ticket.status_url !== "" && !alreadyUploaded) {
    onProgress?.("Waiting for Meko to index the uploaded file…");
    state = await pollUploadStatus(config, ticket.status_url, onProgress);
  }
  return {
    documentKey: ticket.key,
    filename,
    alreadyUploaded,
    state,
  };
}

// ── Result parsing helpers ─────────────────────────────────────────────────

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return undefined;
}

function firstNumber(record: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return undefined;
}

export interface MekoHit {
  readonly id?: string;
  readonly text: string;
  readonly score: number;
  readonly metadata: Record<string, unknown>;
  readonly raw: unknown;
}

function parseItemHit(raw: unknown): MekoHit | null {
  if (typeof raw === "string") {
    const text = raw.trim();
    return text === "" ? null : { text, score: 0, metadata: {}, raw };
  }
  const item = asRecord(raw);
  if (item === null) return null;
  let metadata: Record<string, unknown>;
  const rawMeta = item["metadata"] ?? item["meta"];
  if (typeof rawMeta === "string") {
    try {
      const parsed = JSON.parse(rawMeta) as unknown;
      metadata = asRecord(parsed) ?? {};
    } catch {
      metadata = {};
    }
  } else {
    metadata = asRecord(rawMeta) ?? {};
  }
  const text =
    firstString(item, [
      "text",
      "content",
      "chunk_text",
      "chunk",
      "snippet",
      "memory",
      "page_content",
      "document",
      "body",
    ]) ?? "";
  if (text.trim() === "") return null;
  const id = firstString(item, ["id", "memory_id", "chunk_id", "document_id"]);
  return {
    ...(id !== undefined ? { id } : {}),
    text,
    score:
      firstNumber(item, ["score", "rerank_score", "similarity", "rank_score", "relevance"]) ?? 0,
    metadata,
    raw,
  };
}

function listFrom(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const record = asRecord(value);
  if (record !== null) {
    for (const key of ["items", "results", "hits", "memories", "data"]) {
      if (Array.isArray(record[key])) return record[key] as unknown[];
    }
  }
  return [];
}

export interface ParsedContextSearch {
  readonly knowledgeBase: readonly MekoHit[];
  readonly memory: readonly MekoHit[];
  readonly conversation: readonly MekoHit[];
  readonly raw: unknown;
}

export function parseContextSearch(payload: unknown): ParsedContextSearch {
  const root = asRecord(payload);
  const results = asRecord(root?.["results"]) ?? root ?? {};
  const conversation = asRecord(results["conversation"]);
  const kbRaw = results["knowledge_base"] ?? results["knowledgeBase"] ?? results["kb"];
  const memoryRaw = results["memory"] ?? results["memories"];
  const conversationRaw = conversation?.["hits"] ?? results["conversation_hits"] ?? [];
  const parse = (value: unknown): MekoHit[] =>
    listFrom(value)
      .map(parseItemHit)
      .filter((hit): hit is MekoHit => hit !== null);
  return {
    knowledgeBase: parse(kbRaw),
    memory: parse(memoryRaw),
    conversation: parse(conversationRaw),
    raw: payload,
  };
}

export function parseMemoryHits(payload: unknown): MekoHit[] {
  const root = asRecord(payload);
  const raw = Array.isArray(payload)
    ? payload
    : (root?.["results"] ?? root?.["memories"] ?? root?.["items"] ?? root?.["hits"] ?? []);
  return listFrom(raw)
    .map(parseItemHit)
    .filter((hit): hit is MekoHit => hit !== null);
}

export function parseMemoryAddedId(payload: unknown): string | undefined {
  if (typeof payload === "string") return undefined;
  const root = asRecord(payload);
  if (root === null) return undefined;
  const direct = firstString(root, ["id", "memory_id", "memoryId", "remoteId"]);
  if (direct !== undefined) return direct;
  for (const key of ["results", "memories", "items"]) {
    const list = root[key];
    if (Array.isArray(list)) {
      for (const entry of list) {
        const record = asRecord(entry);
        const id =
          record === null
            ? undefined
            : (firstString(record, ["id", "memory_id", "memoryId"]) ??
              (() => {
                const nested = asRecord(record["memory"]);
                return nested === null
                  ? undefined
                  : firstString(nested, ["id", "memory_id", "memoryId"]);
              })());
        if (id !== undefined) return id;
      }
    }
  }
  return undefined;
}

export function parseHitMetadata(hit: MekoHit): Record<string, unknown> {
  return hit.metadata;
}

/** Recover a SourceRef from a knowledge-base hit carrying an XREF marker. */
export function parseXrefFromText(text: string): {
  readonly ref?: SourceRef;
  readonly cleanText: string;
} {
  const match = /\[XREF\]([\s\S]*?)\[\/XREF\]/.exec(text);
  const cleanText = text
    .replace(/\[XREF\][\s\S]*?\[\/XREF\]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (match === null) return { cleanText };
  try {
    const data = JSON.parse(match[1] ?? "") as Record<string, unknown>;
    const sourceId =
      typeof data["s"] === "string"
        ? data["s"]
        : typeof data["sourceId"] === "string"
          ? data["sourceId"]
          : "";
    if (sourceId === "") return { cleanText };
    const sourceTitle =
      typeof data["st"] === "string"
        ? data["st"]
        : typeof data["sourceTitle"] === "string"
          ? data["sourceTitle"]
          : "Source";
    const chapter =
      typeof data["c"] === "number"
        ? data["c"]
        : typeof data["chapter"] === "number"
          ? data["chapter"]
          : 0;
    const chapterTitle =
      typeof data["ct"] === "string"
        ? data["ct"]
        : typeof data["chapterTitle"] === "string"
          ? data["chapterTitle"]
          : "Context";
    const section =
      typeof data["sec"] === "string"
        ? data["sec"]
        : typeof data["section"] === "string"
          ? data["section"]
          : undefined;
    const page =
      typeof data["p"] === "number"
        ? data["p"]
        : typeof data["page"] === "number"
          ? data["page"]
          : undefined;
    const label =
      typeof data["l"] === "string" && data["l"] !== ""
        ? data["l"]
        : page !== undefined
          ? `Ch. ${chapter} · p. ${page}`
          : `Ch. ${chapter}`;
    return {
      ref: {
        sourceId,
        sourceTitle,
        chapter,
        chapterTitle,
        ...(section !== undefined ? { section } : {}),
        ...(page !== undefined ? { page } : {}),
        label,
      },
      cleanText,
    };
  } catch {
    return { cleanText };
  }
}
