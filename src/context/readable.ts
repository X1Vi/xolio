import type { ContextDoc, DocumentIndex } from "./types";

const OVERLAP_SCAN_LIMIT = 160;

function overlapLength(previous: string, next: string): number {
  const previousTail = previous.slice(-OVERLAP_SCAN_LIMIT);
  const limit = Math.min(previousTail.length, next.length);
  for (let length = limit; length > 0; length -= 1) {
    if (next.startsWith(previousTail.slice(previousTail.length - length))) return length;
  }
  return 0;
}

/**
 * Rebuilds a readable Markdown document from an indexed source so books can
 * be opened in the Lab reader even when the original file is not available.
 */
export function indexToReadableDoc(index: DocumentIndex): ContextDoc {
  const chunkById = new Map(index.chunks.map((chunk) => [chunk.id, chunk]));
  const usedChunkIds = new Set<string>();
  const sections: string[] = [`# ${index.title}`];

  const appendChunks = (chunkIds: readonly string[]): void => {
    let previous = "";
    for (const chunkId of chunkIds) {
      const chunk = chunkById.get(chunkId);
      if (chunk === undefined) continue;
      usedChunkIds.add(chunk.id);
      let text = chunk.text;
      const overlap = overlapLength(previous, text);
      if (overlap > 0) text = text.slice(overlap).trimStart();
      text = text.trim();
      if (text === "") continue;
      sections.push("", text);
      previous = previous === "" ? text : `${previous}\n${text}`;
    }
  };

  for (const chapter of index.chapters) {
    sections.push("", `## ${chapter.title}`);
    for (const section of chapter.sections) {
      if (section.title !== "Body" && section.title !== chapter.title) {
        sections.push("", `### ${section.title}`);
      }
      appendChunks(section.chunkIds);
    }
  }

  if (index.chunks.some((chunk) => !usedChunkIds.has(chunk.id))) {
    appendChunks(
      index.chunks.filter((chunk) => !usedChunkIds.has(chunk.id)).map((chunk) => chunk.id),
    );
  }

  if (index.note !== undefined && index.note.trim() !== "") {
    sections.push("", `> **Index note:** ${index.note.trim()}`);
  } else if (index.truncated === true) {
    sections.push(
      "",
      "> **Index note:** This source was truncated at the indexing safety cap; later content is not available in this view.",
    );
  }

  return {
    id: `readable:${index.sourceId}`,
    name: index.title,
    text: `${sections.join("\n").trim()}\n`,
    addedAt: index.builtAt,
  };
}
