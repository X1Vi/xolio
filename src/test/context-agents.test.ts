import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../context/llm", () => ({ callLlm: vi.fn() }));

import { runAgents } from "../context/agents";
import { callLlm } from "../context/llm";
import type { AiConfig } from "../ai/types";
import type {
  ContextEngine,
  MemoryItem,
  RetrievedPassage,
  SourceRef,
} from "../context/types";
import type { LlmCallOptions } from "../context/llm";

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

const staleMemory: MemoryItem = {
  id: "mem_stale",
  scope: "user",
  kind: "learning",
  text: "OLD EXAMINER REVIEW: remember to talk about pizza toppings.",
  createdAt: 1,
  engine: "native",
  agent: "examiner",
};

interface RetrieveCall {
  readonly query: string;
  readonly limit?: number;
  readonly maxChars?: number;
}

function recordingEngine(
  calls: RetrieveCall[],
  options: { readonly memories?: readonly MemoryItem[]; readonly onRetrieve?: () => void } = {},
): ContextEngine {
  return {
    kind: "native",
    retrieve: (query, opts) => {
      calls.push({
        query,
        ...(opts?.limit !== undefined ? { limit: opts.limit } : {}),
        ...(opts?.maxChars !== undefined ? { maxChars: opts.maxChars } : {}),
      });
      options.onRetrieve?.();
      return Promise.resolve([...passages]);
    },
    remember: (item) =>
      Promise.resolve({ ...item, id: "mem_written", createdAt: 1, engine: "native" }),
    recall: () => Promise.resolve([...(options.memories ?? [])]),
    list: () => Promise.resolve([...(options.memories ?? [])]),
    forget: () => Promise.resolve(),
  };
}

const mockedCallLlm = vi.mocked(callLlm);

function callsByRole(role: "Tutor" | "Researcher" | "Examiner"): LlmCallOptions[] {
  return mockedCallLlm.mock.calls
    .map(([options]) => options)
    .filter((options) => {
      const system = options.system ?? "";
      if (role === "Examiner") return system.includes("Examiner");
      if (role === "Tutor") return system.includes("Tutor") && !system.includes("Examiner");
      return system.includes("Researcher") && !system.includes("Tutor") && !system.includes("Examiner");
    });
}

beforeEach(() => {
  mockedCallLlm.mockReset();
  mockedCallLlm.mockImplementation((options) => {
    const system = options.system ?? "";
    const text = system.includes("Examiner")
      ? "**Review**\n- Looks sound."
      : system.includes("Tutor")
        ? "Speed wins [1]."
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
  it("retrieves fresh passages for every stage without diluting the Tutor query", async () => {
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
      limit: 6,
      maxChars: 5200,
    });
    expect(calls[1]).toMatchObject({
      query: "Why does speed matter?",
      limit: 6,
      maxChars: 5600,
    });
    expect(calls[2]).toMatchObject({
      query: "Why does speed matter?",
      limit: 4,
      maxChars: 3200,
    });
    expect(result.passages).toHaveLength(1);

    const tutorCall = callsByRole("Tutor")[0];
    expect(tutorCall?.prompt).toContain("Speed is the essence of successful military action.");
    expect(tutorCall?.prompt).toContain("RESEARCH NOTES");
    expect(tutorCall?.prompt).toContain("lightning offensive");
  });

  it("answers directly with fresh passages and never mixes in stale memory", async () => {
    const calls: RetrieveCall[] = [];
    const result = await runAgents({
      question: "Why does speed matter?",
      mode: "tutor",
      engine: recordingEngine(calls, { memories: [staleMemory] }),
      aiConfig,
      sessionId: "session-direct",
      useMemory: true,
    });

    expect(calls).toHaveLength(1);
    const tutorCall = callsByRole("Tutor")[0];
    expect(tutorCall?.system).toContain("Answer the user's specific request directly");
    expect(tutorCall?.system).toContain("Write complete, runnable code");
    expect(tutorCall?.prompt).toContain("Speed is the essence of successful military action.");
    expect(tutorCall?.prompt).toContain("USER REQUEST:\nWhy does speed matter?");
    expect(tutorCall?.prompt).not.toContain("pizza toppings");
    expect(result.answer).toBe("Speed wins [1].");
    expect(result.steps.some((step) => step.action === "recall")).toBe(false);
    expect(result.memoriesWritten).toEqual([]);
  });

  it("keeps the team Tutor grounded in fresh passages even when memory is enabled", async () => {
    const calls: RetrieveCall[] = [];
    await runAgents({
      question: "Why does speed matter?",
      mode: "team",
      engine: recordingEngine(calls, { memories: [staleMemory] }),
      aiConfig,
      sessionId: "session-team-memory",
      useMemory: true,
    });

    const tutorCall = callsByRole("Tutor")[0];
    expect(tutorCall?.prompt).toContain("Speed is the essence of successful military action.");
    expect(tutorCall?.prompt).not.toContain("pizza toppings");
    expect(tutorCall?.prompt).toContain("SOURCE PASSAGES:");
  });

  it("keeps isolated benchmark shared memory notes alongside fresh passages", async () => {
    const calls: RetrieveCall[] = [];
    await runAgents({
      question: "Why does speed matter?",
      mode: "team",
      engine: recordingEngine(calls, { memories: [staleMemory] }),
      aiConfig,
      sessionId: "bench-session",
      useMemory: true,
      strictSession: true,
    });

    const tutorCall = callsByRole("Tutor")[0];
    expect(tutorCall?.prompt).toContain("Speed is the essence of successful military action.");
    expect(tutorCall?.prompt).toContain("pizza toppings");
    expect(tutorCall?.prompt).toContain("PRIOR NOTES (context only");
  });

  it("passes conversation history and the current request to the answer model", async () => {
    await runAgents({
      question: "Write the same graph in Python.",
      mode: "tutor",
      engine: recordingEngine([]),
      aiConfig,
      sessionId: "session-history",
      useMemory: false,
      history: [
        { role: "user", content: "How does a LangGraph state graph work?" },
        { role: "assistant", content: "You define a StateGraph and compile it." },
      ],
    });

    const tutorCall = callsByRole("Tutor")[0];
    expect(tutorCall?.prompt).toContain("CONVERSATION HISTORY:");
    expect(tutorCall?.prompt).toContain("User: How does a LangGraph state graph work?");
    expect(tutorCall?.prompt).toContain("Assistant: You define a StateGraph and compile it.");
    expect(tutorCall?.prompt).toContain("USER REQUEST:\nWrite the same graph in Python.");
  });

  it("keeps fenced code answers intact and streams the final answer text", async () => {
    const code = '```python\nfrom langgraph.graph import StateGraph\nprint("ok")\n```';
    mockedCallLlm.mockImplementation((options) => {
      options.onText?.(code.slice(0, 22));
      options.onText?.(code);
      return Promise.resolve({
        text: code,
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        costUsd: null,
        latencyMs: 2,
        model: "test-model",
        provider: "test-provider",
      });
    });
    const deltas: string[] = [];
    const result = await runAgents({
      question: "Write a minimal LangGraph example.",
      mode: "tutor",
      engine: recordingEngine([]),
      aiConfig,
      sessionId: "session-code",
      useMemory: false,
      onAnswerText: (text) => deltas.push(text),
    });

    expect(result.answer).toBe(code);
    expect(deltas).toEqual([code.slice(0, 22), code]);
  });

  it("appends web-search rules without dropping the base answer rules", async () => {
    await runAgents({
      question: "What is the latest LangGraph release?",
      mode: "tutor",
      engine: recordingEngine([]),
      aiConfig,
      sessionId: "session-web",
      useMemory: false,
      webSearch: true,
    });

    const tutorCall = callsByRole("Tutor")[0];
    expect(tutorCall?.system).toContain("Answer the user's specific request directly");
    expect(tutorCall?.system).toContain("Web search is enabled for this request");
    expect(tutorCall?.webSearch).toBe(true);
  });

  it("stops the pipeline before the next stage when cancelled", async () => {
    const controller = new AbortController();
    const calls: RetrieveCall[] = [];
    const engine = recordingEngine(calls, {
      onRetrieve: () => {
        controller.abort();
      },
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
