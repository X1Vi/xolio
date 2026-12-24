import type { BenchQuestion } from "../types";
import theme08Raw from "./theme08.md?raw";

export const THEME08_BOOK = {
  title: "The Art of War",
  author: "Sun Tzu",
  entryId: "pg-132",
  sourceId: "pg-132",
  source: "Project Gutenberg eBook #132 (Lionel Giles translation)",
} as const;

export const THEME08_MARKDOWN = theme08Raw;

const DIFFICULTIES = ["single-chapter", "cross-chapter", "conceptual"] as const;

function parseSourceEntry(entry: string): BenchQuestion["expectedSources"][number] | null {
  const parts = entry.split("|").map((part) => part.trim());
  const chapter = Number(parts[0]);
  if (!Number.isFinite(chapter) || chapter <= 0) return null;
  const title = parts[1] !== undefined && parts[1] !== "" ? parts[1] : undefined;
  const section = parts[2] !== undefined && parts[2] !== "" ? parts[2] : undefined;
  return {
    chapter,
    ...(title !== undefined ? { title } : {}),
    ...(section !== undefined ? { section } : {}),
  };
}

/** Parse the Markdown benchmark test set into structured questions. */
export function parseBenchQuestions(markdown: string): BenchQuestion[] {
  const parts = markdown.split(/^##\s+(Q\d+)\b[^\n]*$/m);
  const questions: BenchQuestion[] = [];
  for (let i = 1; i + 1 < parts.length; i += 2) {
    const id = (parts[i] ?? "").trim().toLowerCase();
    const body = parts[i + 1] ?? "";
    const difficultyMatch = /\*\*Difficulty:\*\*\s*([a-z-]+)/.exec(body);
    const difficultyValue = difficultyMatch?.[1] ?? "";
    const difficulty = (DIFFICULTIES as readonly string[]).includes(difficultyValue)
      ? (difficultyValue as BenchQuestion["difficulty"])
      : null;
    const question = /\*\*Question:\*\*\s*([^\n]+)/.exec(body)?.[1]?.trim() ?? "";
    if (difficulty === null || question === "") continue;

    const sourcesLine = /\*\*Sources:\*\*\s*([^\n]+)/.exec(body)?.[1] ?? "";
    const expectedSources = sourcesLine
      .split(";")
      .map(parseSourceEntry)
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    const pointsBlock = /\*\*Key points:\*\*\s*\n([\s\S]*?)(?:\n\*\*|\n##|$)/.exec(body)?.[1] ?? "";
    const expectedPoints = pointsBlock
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2).trim())
      .filter((line) => line !== "");

    questions.push({
      id,
      question,
      expectedSources,
      expectedPoints,
      difficulty,
    });
  }
  return questions;
}

export const THEME08_QUESTIONS: readonly BenchQuestion[] = parseBenchQuestions(theme08Raw);
