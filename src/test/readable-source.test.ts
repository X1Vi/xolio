import { describe, expect, it } from "vitest";
import { indexToReadableDoc } from "../context/readable";
import type { DocumentIndex } from "../context/types";

function baseIndex(overrides: Partial<DocumentIndex> = {}): DocumentIndex {
  return {
    version: 1,
    sourceId: "book-1",
    sourceKind: "book",
    format: "epub",
    title: "Voyage",
    contentHash: "hash",
    builtAt: 1234,
    chapters: [
      {
        index: 1,
        title: "Planning",
        sections: [
          {
            title: "Supplies",
            chunkIds: ["book-1:c0", "book-1:c1"],
          },
        ],
      },
    ],
    chunks: [
      {
        id: "book-1:c0",
        text: "Check water and food before launch.",
        ref: {
          sourceId: "book-1",
          sourceTitle: "Voyage",
          chapter: 1,
          chapterTitle: "Planning",
          section: "Supplies",
          label: "Ch. 1 · Supplies",
        },
        tokensApprox: 10,
      },
      {
        id: "book-1:c1",
        text: "and food before launch. Pack repair tools.",
        ref: {
          sourceId: "book-1",
          sourceTitle: "Voyage",
          chapter: 1,
          chapterTitle: "Planning",
          section: "Supplies",
          label: "Ch. 1 · Supplies",
        },
        tokensApprox: 12,
      },
    ],
    relations: [],
    ...overrides,
  };
}

describe("indexToReadableDoc", () => {
  it("rebuilds chapters and deduplicates overlapping chunk text", () => {
    const doc = indexToReadableDoc(baseIndex());
    expect(doc.name).toBe("Voyage");
    expect(doc.id).toBe("readable:book-1");
    expect(doc.text).toContain("# Voyage");
    expect(doc.text).toContain("## Planning");
    expect(doc.text).toContain("### Supplies");
    expect(doc.text).toContain("Check water and food before launch.");
    expect(doc.text.match(/food before launch/g)).toHaveLength(1);
    expect(doc.text).toContain("Pack repair tools.");
  });

  it("keeps unreferenced chunks and reports truncation", () => {
    const doc = indexToReadableDoc(
      baseIndex({
        chapters: [],
        truncated: true,
        chunks: [
          {
            id: "book-1:c0",
            text: "Solo chunk text.",
            ref: {
              sourceId: "book-1",
              sourceTitle: "Voyage",
              chapter: 1,
              chapterTitle: "Body",
              label: "Ch. 1",
            },
            tokensApprox: 4,
          },
        ],
      }),
    );
    expect(doc.text).toContain("Solo chunk text.");
    expect(doc.text).toContain("truncated at the indexing safety cap");
  });
});
