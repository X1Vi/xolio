import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../context/llm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../context/llm")>();
  return { ...actual, callLlm: vi.fn() };
});

import { runAgents } from "../context/agents";
import { callLlm } from "../context/llm";
import type { AiConfig } from "../ai/types";
import type { ContextEngine, MemoryItem, RetrievedPassage, SourceRef } from "../context/types";

const aiConfig: AiConfig = {
  providerId: "deepseek",
  model: "deepseek-flash",
  apiKey: "test-key",
  baseUrl: "",
  remember: false,
};

const ref: SourceRef = {
  sourceId: "src:test",
  sourceTitle: "Test Book",
  chapter: 1,
  chapterTitle: "Chapter One",
  label: "Ch. 1",
};

const passages: readonly RetrievedPassage[] = [
  {
    text: "Speed is the essence of successful military action.",
    ref,
    score: 1,
    sourceId: "src:test",
  },
];

const sharedMemory: MemoryItem = {
  id: "mem_research",
  scope: "book",
  kind: "evidence",
  text: "Speed is the essence of successful military action.",
  createdAt: 1,
  engine: "native",
  agent: "researcher",
};

function fakeEngine(memories: readonly MemoryItem[] = []): ContextEngine {
  return {
    kind: "native",
    retrieve: () => Promise.resolve([...passages]),
    remember: (item) =>
      Promise.resolve({ ...item, id: "mem_written", createdAt: 1, engine: "native" }),
    recall: () => Promise.resolve([...memories]),
    list: () => Promise.resolve([...memories]),
    forget: () => Promise.resolve(),
  };
}

const mockedCallLlm = vi.mocked(callLlm);

beforeEach(() => {
  mockedCallLlm.mockReset();
  mockedCallLlm.mockImplementation((options) => {
    const system = options.system ?? "";
    const text = system.includes("Examiner")
      ? "**Review**\n- A quote is not supported.\n\n**Check yourself**\nQ? A."
      : system.includes("Tutor")
        ? 'The book says “all debts are forgiven after thirty days” and "Speed is the essence of successful military action" [Ch. 1].'
        : "Evidence brief from the retrieved passage.";
    return Promise.resolve({
      text,
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 0,
      costUsd: null,
      latencyMs: 2,
      model: "test-model",
      provider: "test-provider",
    });
  });
});

describe("Team-mode quote checks", () => {
  it("returns a quote audit and gives unverified quotes to the Examiner (independent mode)", async () => {
    const result = await runAgents({
      question: "Why does speed matter?",
      mode: "team",
      engine: fakeEngine(),
      aiConfig,
      sessionId: "session-quotes",
      useMemory: false,
    });

    expect(result.quoteAudit?.total).toBe(2);
    expect(result.quoteAudit?.verified).toBe(1);
    expect(result.quoteAudit?.unverified).toBe(1);
    expect(result.quoteAudit?.entries.find((entry) => !entry.verified)?.quote).toContain(
      "all debts",
    );

    const examinerCall = mockedCallLlm.mock.calls.find(([options]) =>
      options.system?.includes("Examiner"),
    );
    expect(examinerCall).toBeDefined();
    const examinerPrompt = examinerCall?.[0].prompt ?? "";
    expect(examinerPrompt).toContain("QUOTE CHECK");
    expect(examinerPrompt).toContain("NOT FOUND IN SOURCE");
    expect(examinerPrompt).toContain("all debts are forgiven after thirty days");
    expect(examinerPrompt).toContain("VERIFIED");
    expect(result.exam).toContain("Review");
  });

  it("passes the quote audit to the Examiner in shared-memory mode", async () => {
    const result = await runAgents({
      question: "Why does speed matter?",
      mode: "team",
      engine: fakeEngine([sharedMemory]),
      aiConfig,
      sessionId: "session-quotes-shared",
      useMemory: true,
    });

    expect(result.quoteAudit?.unverified).toBe(1);
    const examinerCall = mockedCallLlm.mock.calls.find(([options]) =>
      options.system?.includes("Examiner"),
    );
    expect(examinerCall?.[0].prompt).toContain("NOT FOUND IN SOURCE");
  });
});
