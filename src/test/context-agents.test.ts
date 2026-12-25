import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../context/llm", () => ({ callLlm: vi.fn() }));

import { runAgents } from "../context/agents";
import { callLlm } from "../context/llm";
import type { AiConfig } from "../ai/types";
import type { ContextEngine, RetrievedPassage, SourceRef } from "../context/types";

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

interface RetrieveCall {
  readonly query: string;
  readonly limit?: number;
  readonly maxChars?: number;
}

function recordingEngine(calls: RetrieveCall[], onRetrieve?: () => void): ContextEngine {
  return {
    kind: "native",
    retrieve: (query, opts) => {
      calls.push({
        query,
        ...(opts?.limit !== undefined ? { limit: opts.limit } : {}),
        ...(opts?.maxChars !== undefined ? { maxChars: opts.maxChars } : {}),
      });
      onRetrieve?.();
      return Promise.resolve([...passages]);
    },
    remember: (item) =>
      Promise.resolve({ ...item, id: "mem_written", createdAt: 1, engine: "native" }),
    recall: () => Promise.resolve([]),
    list: () => Promise.resolve([]),
    forget: () => Promise.resolve(),
  };
}

const mockedCallLlm = vi.mocked(callLlm);

beforeEach(() => {
  mockedCallLlm.mockReset();
  mockedCallLlm.mockImplementation((options) => {
    const system = options.system ?? "";
    const text = system.includes("Examiner")
      ? "**Review**\n- Looks sound."
      : system.includes("Tutor")
        ? "Speed wins [Ch. 1]."
        : "Evidence brief: lightning offensive and rapid concentration.";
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

describe("agent pipeline reliability and retrieval tuning", () => {
  it("uses per-agent retrieval budgets and sharpens the Tutor query with the Researcher brief", async () => {
    const calls: RetrieveCall[] = [];
    const result = await runAgents({
      question: "Why does speed matter?",
      mode: "team",
      engine: recordingEngine(calls),
      aiConfig,
      sessionId: "session-tuning",
      useMemory: false,
    });

    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({
      query: "Why does speed matter?",
      limit: 8,
      maxChars: 7200,
    });
    expect(calls[1]?.limit).toBe(6);
    expect(calls[1]?.maxChars).toBe(5200);
    expect(calls[1]?.query).toContain("Why does speed matter?");
    expect(calls[1]?.query).toContain("lightning offensive");
    expect(calls[2]).toMatchObject({
      query: "Why does speed matter?",
      limit: 4,
      maxChars: 3200,
    });
    expect(result.passages).toHaveLength(1);
  });

  it("stops the pipeline before the next stage when cancelled", async () => {
    const controller = new AbortController();
    const calls: RetrieveCall[] = [];
    const engine = recordingEngine(calls, () => {
      controller.abort();
    });

    await expect(
      runAgents({
        question: "Why does speed matter?",
        mode: "team",
        engine,
        aiConfig,
        sessionId: "session-cancel",
        useMemory: false,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toHaveLength(1);
    expect(mockedCallLlm).not.toHaveBeenCalled();
  });

  it("does no work when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const calls: RetrieveCall[] = [];

    await expect(
      runAgents({
        question: "Why does speed matter?",
        mode: "team",
        engine: recordingEngine(calls),
        aiConfig,
        sessionId: "session-aborted",
        useMemory: false,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toHaveLength(0);
    expect(mockedCallLlm).not.toHaveBeenCalled();
  });
});
