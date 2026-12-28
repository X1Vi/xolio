import { describe, expect, it } from "vitest";
import {
  citedPassageList,
  citationHref,
  extractCitationNumbers,
  linkCitationsInMarkdown,
  parseCitationHref,
} from "../lab/citations";
import type { RetrievedPassage } from "../context/types";

const passage = (sourceId: string): RetrievedPassage => ({
  text: `Passage from ${sourceId}`,
  ref: {
    sourceId,
    sourceTitle: sourceId,
    chapter: 1,
    chapterTitle: "Chapter 1",
    label: "Ch. 1",
  },
  score: 1,
  sourceId,
});

describe("Lab citation helpers", () => {
  it("builds and parses citation hrefs", () => {
    expect(citationHref(3)).toBe("#xolio-cite-3");
    expect(parseCitationHref("#xolio-cite-3")).toBe(3);
    expect(parseCitationHref("#xolio-cite-0")).toBeNull();
    expect(parseCitationHref("https://example.com")).toBeNull();
  });

  it("linkifies inline citations outside code, math, and existing links", () => {
    const markdown = [
      "One claim [1] and another [2].",
      "Existing [3](https://example.com) link stays.",
      "Inline `[4]` code stays.",
      "Math $[5]$ and display block stay:",
      "$$",
      "[6]",
      "$$",
      "```ts",
      "const values = [7];",
      "```",
      "After code [2] again.",
    ].join("\n");

    const linked = linkCitationsInMarkdown(markdown);
    expect(linked).toContain("[[1]](#xolio-cite-1)");
    expect(linked).toContain("[[2]](#xolio-cite-2)");
    expect(linked).toContain("[3](https://example.com)");
    expect(linked).toContain("`[4]`");
    expect(linked).toContain("$[5]$");
    expect(linked).toContain("\n[6]\n");
    expect(linked).toContain("const values = [7];");
  });

  it("extracts unique citation numbers and maps passages", () => {
    const answer = "A [2] B [1] C [2] D [9] E [link](https://example.com)";
    expect(extractCitationNumbers(answer)).toEqual([2, 1, 9]);
    const passages = [passage("a"), passage("b")];
    expect(
      citedPassageList(answer, passages).map((item) => [item.number, item.passage.sourceId]),
    ).toEqual([
      [1, "a"],
      [2, "b"],
    ]);
  });
});
