import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
}));

import { IndexBuilder } from "../context/chunk";
import {
  buildIndexFromDoc,
  buildIndexFromMarkdownText,
  extractEpubText,
  sha256Hex,
  titleFromFileName,
} from "../context/extract";
import {
  buildBm25,
  clearBm25Cache,
  getBm25,
  retrieveFromIndexes,
  tokenize,
} from "../context/native/retrieve";
import {
  auditCitations,
  auditQuotes,
  formatTokens,
  formatUsd,
  totalsFromSteps,
} from "../context/trace";
import { INDEX_LIMITS, type DocumentIndex, type TraceStep } from "../context/types";

const baseMeta = {
  sourceId: "src:test",
  sourceKind: "book" as const,
  format: "markdown" as const,
  title: "Test Book",
  contentHash: "hash-test",
};

const markdown = [
  "# Test Book",
  "",
  "## Chapter One",
  "",
  "### First Section",
  "",
  "Strategy depends on deception and careful terrain assessment.",
  "",
  "```",
  "## Not a heading inside code",
  "```",
  "",
  "### Second Section",
  "",
  "Prolonged war consumes treasure and exhausts the state.",
  "",
  "## Chapter Two",
  "",
  "Speed is the essence of successful military action.",
].join("\n");

async function testIndex(): Promise<DocumentIndex> {
  return buildIndexFromMarkdownText(baseMeta, markdown);
}

function makeStep(overrides: Partial<TraceStep> = {}): TraceStep {
  return {
    id: "step_1",
    agent: "tutor",
    action: "answer",
    engine: "native",
    inputTokens: 100,
    outputTokens: 50,
    latencyMs: 25,
    refs: [
      {
        sourceId: "src:test",
        sourceTitle: "Test Book",
        chapter: 2,
        chapterTitle: "Chapter Two",
        page: 41,
        label: "Ch. 2 · p. 41",
      },
    ],
    memoryIds: [],
    remoteCalls: 0,
    ...overrides,
  };
}

describe("context extraction and chunking", () => {
  beforeEach(() => {
    clearBm25Cache();
  });

  it("extracts EPUB XHTML with paragraph breaks and without scripts/styles", () => {
    const parsed = new DOMParser().parseFromString(
      "<html><body><h1>Title</h1><p>First paragraph.</p><script>alert(1)</script><p>Second <em>paragraph</em>.</p><ul><li>One</li><li>Two</li></ul></body></html>",
      "text/html",
    );
    const text = extractEpubText(parsed.body);
    expect(text).toContain("Title\n\nFirst paragraph.");
    expect(text).toContain("Second paragraph.");
    expect(text).toContain("One\n\nTwo");
    expect(text).not.toContain("alert(1)");
  });

  it("parses markdown chapters, sections, and fenced code safely", async () => {
    const index = await testIndex();
    expect(index.chapters.map((chapter) => chapter.title)).toEqual(["Chapter One", "Chapter Two"]);
    expect(index.chapters[0]?.sections.map((section) => section.title)).toEqual([
      "First Section",
      "Second Section",
    ]);
    const firstChunk = index.chunks[0];
    expect(firstChunk?.ref.chapter).toBe(1);
    expect(firstChunk?.ref.section).toBe("First Section");
    expect(firstChunk?.ref.label).toContain("Ch. 1");
    expect(index.chunks.some((chunk) => chunk.ref.chapter === 2)).toBe(true);
    expect(index.chunks.map((chunk) => chunk.text).join("\n")).toContain("deception");
  });

  it("turns heading-free documents into one chapter without losing text", async () => {
    const index = await buildIndexFromMarkdownText(
      { ...baseMeta, sourceKind: "doc", title: "Plain Notes" },
      "First paragraph about roots.\n\nSecond paragraph about branches.",
    );
    expect(index.chapters).toHaveLength(1);
    expect(index.chapters[0]?.title).toBe("Plain Notes");
    expect(index.chunks).toHaveLength(1);
    expect(index.chunks[0]?.text).toContain("First paragraph");
    expect(index.chunks[0]?.text).toContain("Second paragraph");
  });

  it("derives doc metadata, hashes deterministically, and names titles", async () => {
    const doc = { id: "doc:1", name: "my_notes.md", text: "# Notes\n\nSome context.", addedAt: 1 };
    const index = await buildIndexFromDoc(doc);
    expect(index.sourceKind).toBe("doc");
    expect(index.format).toBe("markdown");
    expect(index.title).toBe("my notes");
    expect(index.contentHash).toBe(await sha256Hex(doc.text));
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(titleFromFileName("chapter_one.epub")).toBe("chapter one");
  });

  it("chunks long text with references, bounded size, overlap, and unique ids", () => {
    const builder = new IndexBuilder({
      ...baseMeta,
      sourceId: "book:long",
      maxChars: 100_000,
    });
    builder.startChapter("Long Chapter", 3);
    builder.startSection("Long Section", 3);
    const paragraphs: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      paragraphs.push(
        `Paragraph ${i} discusses strategy, formation, logistics, terrain, weather, and leadership in detail. ` +
          "It keeps going so the builder has to split the content across multiple chunks safely.",
      );
    }
    builder.addText(paragraphs.join("\n\n"));
    const index = builder.finish();
    expect(index.chunks.length).toBeGreaterThan(1);
    const ids = new Set(index.chunks.map((chunk) => chunk.id));
    expect(ids.size).toBe(index.chunks.length);
    for (const chunk of index.chunks) {
      expect(chunk.id.startsWith("book:long:c")).toBe(true);
      expect(chunk.ref.chapter).toBe(1);
      expect(chunk.ref.section).toBe("Long Section");
      expect(chunk.ref.page).toBe(3);
      expect(chunk.text.length).toBeLessThanOrEqual(
        INDEX_LIMITS.chunkMax + INDEX_LIMITS.chunkOverlap,
      );
      expect(chunk.tokensApprox).toBe(Math.ceil(chunk.text.length / 4));
    }
    expect(index.chunks[0]?.ref.label).toBe("Ch. 1 · p. 3");
  });

  it("stops at the safety character cap and marks the index truncated", () => {
    const builder = new IndexBuilder({ ...baseMeta, maxChars: 200 });
    builder.startChapter("Capped");
    builder.addText("alpha ".repeat(80));
    const index = builder.finish();
    expect(index.truncated).toBe(true);
    expect(index.note).toContain("safety cap");
    expect(index.chunks.length).toBeGreaterThan(0);
  });

  it("honors abort signals while extracting", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      buildIndexFromMarkdownText(baseMeta, markdown, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("native retrieval", () => {
  beforeEach(() => {
    clearBm25Cache();
  });

  it("tokenizes with stopword removal and light stemming", () => {
    expect(tokenize("The strategies are running quickly!")).toEqual([
      "strategy",
      "runn",
      "quickly",
    ]);
    expect(tokenize("the and of")).toEqual([]);
  });

  it("ranks matching chapter/section passages and cites their refs", async () => {
    const index = await testIndex();
    const results = retrieveFromIndexes([index], "deception strategy");
    expect(results.length).toBeGreaterThan(0);
    const top = results[0];
    expect(top?.ref.chapter).toBe(1);
    expect(top?.ref.section).toBe("First Section");
    expect(top?.ref.sourceId).toBe("src:test");
    expect(top?.text).toContain("deception");
    expect(top?.score).toBeGreaterThan(0);
  });

  it("applies heading boosts in BM25 scoring", () => {
    const builder = new IndexBuilder({ ...baseMeta, maxChars: 100_000 });
    builder.startChapter("Book");
    builder.startSection("Terrain");
    builder.addText("terrain matters in every engagement");
    builder.startSection("Other");
    builder.addText("terrain matters in every engagement");
    const index = builder.finish();
    const results = retrieveFromIndexes([index], "terrain");
    expect(results[0]?.ref.section).toBe("Terrain");
  });

  it("returns no passages for stopword-only or filtered-out queries", async () => {
    const index = await testIndex();
    expect(retrieveFromIndexes([index], "the and of")).toEqual([]);
    expect(retrieveFromIndexes([index], "deception", { sourceIds: ["another:source"] })).toEqual(
      [],
    );
  });

  it("caps retrieved text to the requested budget and passage limit", async () => {
    const index = await testIndex();
    const budgeted = retrieveFromIndexes([index], "strategy deception war treasure", {
      maxChars: 200,
      limit: 6,
    });
    expect(budgeted.length).toBeGreaterThan(0);
    const totalChars = budgeted.reduce((sum, passage) => sum + passage.text.length, 0);
    expect(totalChars).toBeLessThanOrEqual(200);
    expect(
      retrieveFromIndexes([index], "strategy deception war treasure", { limit: 1 }),
    ).toHaveLength(1);
  });

  it("merges adjacent matching chunks from the same source", () => {
    const builder = new IndexBuilder({ ...baseMeta, maxChars: 100_000 });
    builder.startChapter("Merged");
    builder.startSection("Repeated");
    const paragraphs: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      paragraphs.push(
        `Fortress paragraph ${i} explains how a fortress is supplied and defended during a fortress siege.`,
      );
    }
    builder.addText(paragraphs.join("\n\n"));
    const index = builder.finish();
    expect(index.chunks.length).toBeGreaterThan(1);
    const results = retrieveFromIndexes([index], "fortress", { maxChars: 6000, limit: 6 });
    expect(results.length).toBeLessThan(index.chunks.length);
    const mergedText = results.map((result) => result.text).join("\n");
    expect(mergedText).toContain("Fortress paragraph 0");
    expect(mergedText).toContain("Fortress paragraph 29");
    for (let i = 0; i < 30; i += 1) {
      expect(mergedText.split(`Fortress paragraph ${i} `).length - 1).toBe(1);
    }
  });

  it("does not merge adjacent chunks across section boundaries", () => {
    const builder = new IndexBuilder({ ...baseMeta, maxChars: 100_000 });
    builder.startChapter("Book");
    builder.startSection("Alpha");
    builder.addText("fortress alpha section explains the alpha fortress plan.");
    builder.startSection("Beta");
    builder.addText("fortress beta section explains the beta fortress plan.");
    const index = builder.finish();
    const results = retrieveFromIndexes([index], "fortress");
    expect(results).toHaveLength(2);
    const alpha = results.find((result) => result.ref.section === "Alpha");
    expect(alpha?.text).toContain("alpha fortress");
    expect(alpha?.text).not.toContain("beta fortress");
  });

  it("answers broad overview questions with chapter-spanning passages", () => {
    const builder = new IndexBuilder({ ...baseMeta, maxChars: 100_000 });
    builder.startChapter("Planning");
    builder.addText("Planning chapter covers goals and preparation in detail.");
    builder.startChapter("Execution");
    builder.addText("Execution chapter covers running the process and reviewing it.");
    const index = builder.finish();
    const results = retrieveFromIndexes([index], "Summarize the key ideas in my sources");
    expect(results.length).toBe(2);
    expect(results.map((result) => result.ref.chapterTitle)).toEqual(["Planning", "Execution"]);
    expect(results[0]?.text).toContain("Planning chapter");
    expect(results[1]?.text).toContain("Execution chapter");
  });

  it("builds and caches BM25 indexes by source and content hash", async () => {
    const index = await testIndex();
    const built = buildBm25(index);
    expect(built.n).toBe(index.chunks.length);
    expect(built.postings.get("deception")).toBeDefined();
    const first = getBm25(index);
    expect(getBm25(index)).toBe(first);
    clearBm25Cache();
    expect(getBm25(index)).not.toBe(first);
  });
});

describe("trace helpers", () => {
  it("sums step totals and formats tokens and costs", () => {
    const totals = totalsFromSteps([
      makeStep({ inputTokens: 100, outputTokens: 20, costUsd: 0.0001, remoteCalls: 1 }),
      makeStep({
        id: "step_2",
        inputTokens: 50,
        outputTokens: 10,
        cacheReadTokens: 30,
        costUsd: null,
        latencyMs: 10,
      }),
    ]);
    expect(totals).toEqual({
      inputTokens: 150,
      outputTokens: 30,
      cacheReadTokens: 30,
      costUsd: 0.0001,
      latencyMs: 35,
      remoteCalls: 1,
    });
    expect(formatTokens(1234)).toBe("1,234");
    expect(formatTokens(15_000)).toBe("15.0k");
    expect(formatTokens(2_500_000)).toBe("2.50M");
    expect(formatUsd(null)).toBe("n/a");
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(0.00123)).toBe("$0.00123");
    expect(formatUsd(1.5)).toBe("$1.5000");
  });

  it("audits which answer-influencing refs were actually cited", () => {
    const ch2 = makeStep().refs[0];
    const ch3: TraceStep["refs"][number] = {
      sourceId: "src:test",
      sourceTitle: "Test Book",
      chapter: 3,
      chapterTitle: "Chapter Three",
      label: "Ch. 3",
    };
    const steps: TraceStep[] = [
      makeStep({ refs: ch2 === undefined ? [] : [ch2], usedInAnswer: true }),
      makeStep({ id: "step_2", refs: [ch3], usedInAnswer: false }),
    ];
    const audit = auditCitations("As the book says [Ch. 2 · p. 41], and maybe [Ch. 3].", steps);
    expect(audit.citations).toEqual(["Ch. 2 · p. 41", "Ch. 3"]);
    expect(audit.citedRefs.map((ref) => ref.chapter)).toEqual([2]);
    expect(audit.uncitedRefs).toHaveLength(0);
    expect(audit.unknown).toContain("Ch. 3");

    const unknownAudit = auditCitations("See [Ch. 9] and [Memory · Book memory].", steps);
    expect(unknownAudit.unknown).toEqual(["Ch. 9", "Memory · Book memory"]);
    expect(unknownAudit.citedRefs).toHaveLength(0);
  });

  it("checks quoted spans against source passages and flags invented quotes", () => {
    const sources = [
      "Speed is the essence of successful military action.",
      "Strategy depends on deception and careful terrain assessment.",
    ];
    const audit = auditQuotes(
      'The book says “speed is the essence of successful military action” and "all debts are forgiven after 30 days". It also says "deception ... terrain assessment" [Ch. 1]. Code `"not a quote"` is ignored.',
      sources,
    );
    expect(audit.total).toBe(3);
    expect(audit.verified).toBe(2);
    expect(audit.unverified).toBe(1);
    const missing = audit.entries.find((entry) => !entry.verified);
    expect(missing?.quote).toContain("all debts");
  });

  it("tolerates citation labels, PDF hyphenation, and typographic quote variants inside quotes", () => {
    const sources = [
      "The international system was trans\u200Bformed by the inter-\nnational trade routes.",
      "Strategy depends on deception and careful terrain assessment.",
    ];
    const audit = auditQuotes(
      'As noted, "international system was transformed [Ch. 1]" and «Strategy depends on deception» and „careful terrain assessment“.',
      sources,
    );
    expect(audit.total).toBe(3);
    expect(audit.verified).toBe(3);
    expect(audit.unverified).toBe(0);

    const elided = auditQuotes(
      '"Strategy depends on deception […] careful terrain assessment"',
      sources,
    );
    expect(elided.verified).toBe(1);
  });

  it("maps numeric citations to passages and falls back when steps have no answer refs", () => {
    const passageRef: TraceStep["refs"][number] = {
      sourceId: "src:test",
      sourceTitle: "Test Book",
      chapter: 4,
      chapterTitle: "Chapter Four",
      label: "Ch. 4",
    };
    const audit = auditCitations(
      "A claim [1], a missing claim [2].",
      [makeStep({ refs: [], usedInAnswer: false })],
      [{ text: "claim", ref: passageRef, score: 1, sourceId: "src:test" }],
    );
    expect(audit.citedRefs.map((ref) => ref.chapter)).toEqual([4]);
    expect(audit.unknown).toEqual(["2"]);
  });
});
