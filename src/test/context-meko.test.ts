import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
}));

import { buildIndexFromMarkdownText } from "../context/extract";
import {
  indexToMarkdownBundle,
  listDatapacks,
  mcpUrl,
  parseContextSearch,
  parseHitMetadata,
  parseMemoryAddedId,
  parseMemoryHits,
  parseXrefFromText,
  restBaseUrl,
  unwrapMcpPayload,
  uploadProxyUrl,
} from "../context/meko/client";

const meta = {
  sourceId: "book:1",
  sourceKind: "book" as const,
  format: "markdown" as const,
  title: "Bundle Book",
  contentHash: "bundle-hash",
};

describe("Meko client adapters", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes datapack list items from paged and array responses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              items: [
                {
                  datapack_id: "dp_page",
                  datapack_name: "Workspace",
                  description: "Team context",
                  grant: "owner",
                },
              ],
              has_more: false,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ datapack_id: "dp_array", datapack_name: "default" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const config = { apiKey: "key", datapackId: "" };
    expect(await listDatapacks(config)).toEqual([
      { id: "dp_page", name: "Workspace", description: "Team context" },
    ]);
    expect(await listDatapacks(config)).toEqual([{ id: "dp_array", name: "default" }]);
  });

  it("builds same-origin proxy URLs and respects a custom proxy base", () => {
    const empty = { apiKey: "key", datapackId: "dp" };
    expect(restBaseUrl(empty)).toBe("/api/context/meko/rest");
    expect(mcpUrl(empty)).toBe("/api/context/meko/mcp");
    expect(uploadProxyUrl(empty)).toBe("/api/context/meko/upload");
    const custom = { ...empty, proxyBase: "https://proxy.example///" };
    expect(restBaseUrl(custom)).toBe("https://proxy.example/api/context/meko/rest");
    expect(mcpUrl(custom)).toBe("https://proxy.example/api/context/meko/mcp");
    expect(uploadProxyUrl(custom)).toBe("https://proxy.example/api/context/meko/upload");
  });

  it("serializes an index to markdown with collapsible XREF markers", async () => {
    const index = await buildIndexFromMarkdownText(
      meta,
      "## Chapter One\n\n### Section A\n\nStrategy text about deception.\n",
    );
    const bundle = indexToMarkdownBundle(index);
    expect(bundle).toContain("# Bundle Book");
    expect(bundle).toContain("## Chapter 1: Chapter One");
    expect(bundle).toContain("### Section A");
    expect(bundle).toContain("[XREF]");
    expect(bundle).toContain("[/XREF]");
    const chunk = index.chunks[0];
    expect(chunk).toBeDefined();
    const marker = /\[XREF\](.*?)\[\/XREF\]/.exec(bundle);
    expect(marker).not.toBeNull();
    const recovered = parseXrefFromText(
      `${bundle.slice(bundle.indexOf("[XREF]"), bundle.indexOf("[/XREF]") + 7)}\n${chunk?.text ?? ""}`,
    );
    expect(recovered.ref?.sourceId).toBe("book:1");
    expect(recovered.ref?.chapter).toBe(1);
    expect(recovered.ref?.section).toBe("Section A");
    expect(recovered.cleanText).toBe(chunk?.text);
  });

  it("unwraps Meko's structuredContent result envelopes for search and memory tools", () => {
    const search = unwrapMcpPayload({
      result: JSON.stringify({
        results: { knowledge_base: [{ chunk_text: "Terrain passage", rerank_score: 0.9 }] },
      }),
    });
    expect(parseContextSearch(search).knowledgeBase[0]?.text).toBe("Terrain passage");
    const memory = unwrapMcpPayload({
      result: JSON.stringify({ results: [{ id: "m1", memory: "Remember this" }] }),
    });
    expect(parseMemoryHits(memory)[0]?.text).toBe("Remember this");
    expect(unwrapMcpPayload({ results: [] })).toEqual({ results: [] });
    expect(unwrapMcpPayload('[{"id":"1"}]')).toEqual([{ id: "1" }]);
  });

  it("parses context_search knowledge base, memory, and conversation hits", () => {
    const parsed = parseContextSearch({
      results: {
        knowledge_base: [
          {
            id: "kb1",
            text: "Passage about terrain",
            score: 0.91,
            metadata: '{"section":"Terrain"}',
          },
          { text: "" },
          "plain string hit",
        ],
        memory: [{ memory_id: "mem1", content: "Remember deception", metadata: { scope: "book" } }],
        conversation: { hits: [{ id: "c1", snippet: "Earlier turn", similarity: 0.4 }] },
      },
    });
    expect(parsed.knowledgeBase).toHaveLength(2);
    const kbHit = parsed.knowledgeBase[0];
    expect(kbHit?.id).toBe("kb1");
    expect(kbHit?.score).toBe(0.91);
    if (kbHit !== undefined) expect(parseHitMetadata(kbHit)).toEqual({ section: "Terrain" });
    const memoryHit = parsed.memory[0];
    expect(memoryHit?.id).toBe("mem1");
    expect(memoryHit?.text).toBe("Remember deception");
    if (memoryHit !== undefined) expect(parseHitMetadata(memoryHit)).toEqual({ scope: "book" });
    expect(parsed.conversation[0]?.text).toBe("Earlier turn");
    expect(parsed.conversation[0]?.score).toBe(0.4);
  });

  it("parses memory search payloads across shapes and tolerates bad metadata", () => {
    const hits = parseMemoryHits({
      results: [
        { id: "m1", memory: "Shared finding", score: 2, metadata: "not json" },
        { memory_id: "m2", chunk_text: "Second finding", relevance: 1.5 },
      ],
    });
    expect(hits.map((hit) => hit.id)).toEqual(["m1", "m2"]);
    expect(hits[0]?.metadata).toEqual({});
    expect(hits[1]?.score).toBe(1.5);
    expect(parseMemoryHits("not a payload")).toEqual([]);
    expect(parseMemoryHits({ memories: [{ id: "m3", page_content: "Third" }] })[0]?.text).toBe(
      "Third",
    );
  });

  it("extracts the remote memory id from common payload shapes", () => {
    expect(parseMemoryAddedId({ id: "direct-id" })).toBe("direct-id");
    expect(parseMemoryAddedId({ results: [{ memory_id: "nested-id" }] })).toBe("nested-id");
    expect(parseMemoryAddedId({ memories: [{ memory: { id: "inner-id" } }] })).toBe("inner-id");
    expect(parseMemoryAddedId({ data: { id: "not-parsed" } })).toBeUndefined();
    expect(parseMemoryAddedId("text")).toBeUndefined();
  });

  it("recovers refs from XREF markers and leaves clean text on malformed input", () => {
    const custom = parseXrefFromText(
      '[XREF]{"s":"doc:9","st":"Notes","c":3,"ct":"Three","sec":"Topic","p":7,"l":"Ch. 3 · p. 7"}[/XREF]\nBody text',
    );
    expect(custom.ref).toEqual({
      sourceId: "doc:9",
      sourceTitle: "Notes",
      chapter: 3,
      chapterTitle: "Three",
      section: "Topic",
      page: 7,
      label: "Ch. 3 · p. 7",
    });
    expect(custom.cleanText).toBe("Body text");

    const fallback = parseXrefFromText("[XREF]{bad json}[/XREF]\nBody");
    expect(fallback.ref).toBeUndefined();
    expect(fallback.cleanText).toBe("Body");
    expect(parseXrefFromText("No marker here")).toEqual({ cleanText: "No marker here" });
  });
});
