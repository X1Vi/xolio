import { callLlm } from "../context/llm";
import type { ChatRecord } from "../context/desktopStore";
import type { AiConfig } from "../ai/types";

export interface FollowUpResult {
  readonly questions: readonly string[];
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly latencyMs: number;
  readonly model: string;
}

function uniqueQuestions(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const questions: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const text = value.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim();
    if (text.length < 8 || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    questions.push(text);
    if (questions.length === 5) break;
  }
  return questions;
}

export function parseFollowUpQuestions(text: string): string[] {
  const trimmed = text.trim();
  const objectMatch = /\{[\s\S]*\}/.exec(trimmed);
  if (objectMatch?.[0] !== undefined) {
    try {
      const parsed = JSON.parse(objectMatch[0]) as { questions?: unknown };
      if (Array.isArray(parsed.questions)) {
        const questions = uniqueQuestions(parsed.questions);
        if (questions.length > 0) return questions;
      }
    } catch {
      // Fall back to the model's one-question-per-line response.
    }
  }
  return uniqueQuestions(trimmed.split(/\r?\n/));
}

export async function generateFollowUpQuestions(
  config: AiConfig,
  chat: ChatRecord,
  signal?: AbortSignal,
): Promise<FollowUpResult> {
  const context = chat.passages
    .slice(0, 5)
    .map((passage) => `[${passage.ref.label}] ${passage.text.slice(0, 650)}`)
    .join("\n\n");
  const result = await callLlm({
    config,
    system:
      "You create thoughtful follow-up questions for a reader based only on the supplied chat and cited context. Return one JSON object with a questions array containing exactly five distinct, open-ended questions. Do not answer the questions. Keep them clear and individually askable.",
    prompt: [
      `READER'S QUESTION:\n${chat.question}`,
      `ANSWER:\n${chat.answer.slice(0, 6500)}`,
      `CITED CONTEXT:\n${context || "(no passages saved)"}`,
      'Return JSON only: {"questions":["...","...","...","...","..."]}',
    ].join("\n\n"),
    maxOutputTokens: 700,
    temperature: 0.35,
    ...(signal !== undefined ? { abortSignal: signal } : {}),
  });
  const questions = parseFollowUpQuestions(result.text);
  if (questions.length === 0) {
    throw new Error("The model did not return usable follow-up questions. Try again.");
  }
  return {
    questions,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    costUsd: result.costUsd,
    latencyMs: result.latencyMs,
    model: result.model,
  };
}
