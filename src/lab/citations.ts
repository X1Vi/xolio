import type { RetrievedPassage } from "../context/types";

const CITATION_HREF_PREFIX = "#xolio-cite-";

/** Anchor id used for citation links rendered inside Lab answers. */
export function citationAnchorId(number: number): string {
  return `xolio-cite-${number}`;
}

export function citationHref(number: number): string {
  return `${CITATION_HREF_PREFIX}${number}`;
}

/** Parse a `#xolio-cite-N` link back into its citation number. */
export function parseCitationHref(href: string | undefined): number | null {
  if (href === undefined) return null;
  const match = /^#xolio-cite-(\d{1,3})$/.exec(href.trim());
  if (match === null) return null;
  const value = Number(match[1]);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function linkCitationsInSegment(segment: string): string {
  return segment.replace(/\[(\d{1,3})\](?!\()/g, (_match, raw: string) => {
    const number = Number(raw);
    if (!Number.isInteger(number) || number < 1) return `[${raw}]`;
    return `[[${number}]](${citationHref(number)})`;
  });
}

/**
 * Turn inline numeric citations like `[2]` into Markdown links while leaving
 * fenced code, inline code, display math, and existing Markdown links alone.
 */
export function linkCitationsInMarkdown(text: string): string {
  const lines = text.split("\n");
  const output: string[] = [];
  let fence: string | null = null;
  let displayMath = false;

  for (const line of lines) {
    const fenceMatch = /^\s*(```+|~~~+)/.exec(line);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1] ?? "```";
      if (fence === null) fence = marker[0] ?? "`";
      else if (marker.startsWith(fence)) fence = null;
      output.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (displayMath) {
      output.push(line);
      if (trimmed.includes("$$")) displayMath = false;
      continue;
    }
    if (trimmed.startsWith("$$")) {
      output.push(line);
      displayMath = !trimmed.includes("$$", 2);
      continue;
    }
    if (fence !== null) {
      output.push(line);
      continue;
    }

    // Protect inline code and inline math from citation rewriting.
    const segments = line.split(/(`[^`]*`|\$[^$\n]+\$)/g);
    output.push(
      segments
        .map((segment, index) => {
          if (index % 2 === 1) return segment;
          return linkCitationsInSegment(segment);
        })
        .join(""),
    );
  }

  return output.join("\n");
}

/** Unique citation numbers in order of first appearance. */
export function extractCitationNumbers(text: string): number[] {
  const seen = new Set<number>();
  const numbers: number[] = [];
  const pattern = /\[(\d{1,3})\](?!\()/g;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    const value = Number(match[1]);
    if (Number.isInteger(value) && value >= 1 && !seen.has(value)) {
      seen.add(value);
      numbers.push(value);
    }
    match = pattern.exec(text);
  }
  return numbers;
}

export interface CitedPassage {
  readonly number: number;
  readonly passage: RetrievedPassage;
}

/** Cited passages in citation-number order, ignoring out-of-range numbers. */
export function citedPassageList(
  answer: string,
  passages: readonly RetrievedPassage[],
): readonly CitedPassage[] {
  return extractCitationNumbers(answer)
    .map((number) => {
      const passage = passages[number - 1];
      return passage === undefined ? null : { number, passage };
    })
    .filter((entry): entry is CitedPassage => entry !== null)
    .sort((a, b) => a.number - b.number);
}
