import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../context/llm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../context/llm")>();
  return { ...actual, callLlm: vi.fn() };
});

import { formatReviewMarkdown, parseAgentReview, runAgents, verifyAnswer } from "../context/agents";
import { callLlm } from "../context/llm";
import type { AiConfig } from "../ai/types";
import type {
  ContextEngine,
  MemoryItem,
  RetrievedPassage,
  SourceRef,
  TraceStep,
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
      return (
        system.includes("Researcher") && !system.includes("Tutor") && !system.includes("Examiner")
      );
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
  it("shares one evidence pack across Researcher, Tutor, and Examiner", async () => {
    const calls: RetrieveCall[] = [];
    const result = await runAgents({
      question: "Why does speed matter?",
      mode: "team",
      engine: recordingEngine(calls),
      aiConfig,
      sessionId: "session-tuning",
      useMemory: false,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      query: "Why does speed matter?",
      limit: 8,
      maxChars: 7200,
    });
    expect(result.passages).toHaveLength(1);

    const tutorCall = callsByRole("Tutor")[0];
    expect(tutorCall?.prompt).toContain("Speed is the essence of successful military action.");
    expect(tutorCall?.prompt).toContain("RESEARCH NOTES");
    expect(tutorCall?.prompt).toContain("lightning offensive");

    const examinerCall = callsByRole("Examiner")[0];
    expect(examinerCall?.prompt).toContain("Speed is the essence of successful military action.");
    expect(examinerCall?.prompt).toContain("TUTOR ANSWER TO REVIEW:\nSpeed wins [1].");
    expect(examinerCall?.prompt).toContain("QUOTE CHECK");
    expect(result.review).toMatchObject({
      issues: [],
      missing: [],
      corrections: [],
      revised: false,
    });
    expect(result.exam).toContain("Review");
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
    expect(tutorCall?.system).toContain("```mermaid");
    expect(tutorCall?.system).toContain("```chart");
    expect(tutorCall?.system).toContain("line, bar, area, pie, scatter, radar");
    expect(tutorCall?.system).toContain("finite JSON numbers");
    expect(tutorCall?.system).toContain("```formula");
    expect(tutorCall?.system).toContain("Teaching equations");
    expect(tutorCall?.system).toContain("plainMeaning");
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

  it("runs one gap search and shares the expanded evidence pack", async () => {
    mockedCallLlm.mockImplementation((options) => {
      const system = options.system ?? "";
      const text = system.includes("Examiner")
        ? JSON.stringify({ summary: "Looks sound.", issues: [], missing: [], corrections: [] })
        : system.includes("Tutor")
          ? "Speed wins [1] [2]."
          : "**Findings**\n- Speed matters [1].\n\n**Gaps / uncertainty**\n- The passages do not explain the 30-day rule.";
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
    const retrieved: string[] = [];
    const gapPassage: RetrievedPassage = {
      text: "Gap passage: debts are forgiven after thirty days.",
      ref: { ...ref, chapter: 2, chapterTitle: "Chapter Two", label: "Ch. 2" },
      score: 1,
      sourceId: "src:test",
      chunkId: "gap-1",
    };
    const engine: ContextEngine = {
      kind: "native",
      retrieve: (query) => {
        retrieved.push(query);
        return Promise.resolve(query.includes("30-day") ? [gapPassage] : [...passages]);
      },
      remember: (item) =>
        Promise.resolve({ ...item, id: "mem_written", createdAt: 1, engine: "native" }),
      recall: () => Promise.resolve([]),
      list: () => Promise.resolve([]),
      forget: () => Promise.resolve(),
    };

    const result = await runAgents({
      question: "Why does speed matter?",
      mode: "team",
      engine,
      aiConfig,
      sessionId: "session-gaps",
      useMemory: false,
    });

    expect(retrieved).toHaveLength(2);
    expect(retrieved[0]).toBe("Why does speed matter?");
    expect(retrieved[1]).toContain("Why does speed matter?");
    expect(retrieved[1]).toContain("30-day rule");
    const tutorCall = callsByRole("Tutor")[0];
    expect(tutorCall?.prompt).toContain("[1] Test Book — Ch. 1");
    expect(tutorCall?.prompt).toContain("[2] Test Book — Ch. 2");
    expect(tutorCall?.prompt).toContain("Gap passage: debts are forgiven");
    const examinerCall = callsByRole("Examiner")[0];
    expect(examinerCall?.prompt).toContain("[2] Test Book — Ch. 2");
    expect(result.passages.map((item) => item.chunkId ?? item.ref.label)).toEqual([
      "Ch. 1",
      "gap-1",
    ]);
    expect(result.review?.revised).toBe(false);
  });

  it("auto-revises once when the Examiner flags issues", async () => {
    mockedCallLlm.mockImplementation((options) => {
      const system = options.system ?? "";
      let text: string;
      if (system.includes("Examiner")) {
        text = JSON.stringify({
          summary: "One unsupported claim.",
          issues: ["Claim X is unsupported."],
          missing: ["Mention Y."],
          corrections: ["Remove claim X."],
        });
      } else if (system.includes("revising your previous answer")) {
        text = "Revised answer [1].";
      } else if (system.includes("Tutor")) {
        text = "Initial answer [1].";
      } else {
        text = "**Findings**\n- Speed matters [1].\n\n**Gaps / uncertainty**\n- None";
      }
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
    const calls: RetrieveCall[] = [];
    const result = await runAgents({
      question: "Why does speed matter?",
      mode: "team",
      engine: recordingEngine(calls),
      aiConfig,
      sessionId: "session-revise",
      useMemory: false,
    });

    expect(calls).toHaveLength(1);
    expect(mockedCallLlm).toHaveBeenCalledTimes(4);
    const revisionCall = mockedCallLlm.mock.calls
      .map(([options]) => options)
      .find((options) => (options.system ?? "").includes("revising your previous answer"));
    expect(revisionCall?.prompt).toContain("PREVIOUS ANSWER:\nInitial answer [1].");
    expect(revisionCall?.prompt).toContain("REVIEW NOTES:");
    expect(revisionCall?.prompt).toContain("Remove claim X.");
    expect(result.answer).toBe("Revised answer [1].");
    expect(result.review).toMatchObject({
      summary: "One unsupported claim.",
      issues: ["Claim X is unsupported."],
      missing: ["Mention Y."],
      corrections: ["Remove claim X."],
      revised: true,
    });
    expect(result.exam).toContain("**Issues**");
    expect(result.exam).toContain("Remove claim X.");
    expect(result.steps.map((step) => step.action)).toEqual([
      "retrieve",
      "research",
      "answer",
      "examine",
      "revise",
    ]);
  });

  it("skips revision when the Examiner finds no issues", async () => {
    mockedCallLlm.mockImplementation((options) => {
      const system = options.system ?? "";
      const text = system.includes("Examiner")
        ? JSON.stringify({ summary: "Looks accurate.", issues: [], missing: [], corrections: [] })
        : system.includes("Tutor")
          ? "Initial answer [1]."
          : "**Findings**\n- Speed matters [1].\n\n**Gaps / uncertainty**\n- None";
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
    const result = await runAgents({
      question: "Why does speed matter?",
      mode: "team",
      engine: recordingEngine([]),
      aiConfig,
      sessionId: "session-clean",
      useMemory: false,
    });

    expect(mockedCallLlm).toHaveBeenCalledTimes(3);
    expect(result.answer).toBe("Initial answer [1].");
    expect(result.review?.revised).toBe(false);
    expect(result.steps.some((step) => step.action === "revise")).toBe(false);
  });

  it("gives Researcher-only and Examiner-only modes clear, targeted prompts", async () => {
    mockedCallLlm.mockImplementation((options) => {
      const system = options.system ?? "";
      const text = system.includes("Examiner")
        ? "Review of the previous answer."
        : "**Findings**\n- Speed matters [1].\n\n**Gaps / uncertainty**\n- None";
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

    const brief = await runAgents({
      question: "Why does speed matter?",
      mode: "researcher",
      engine: recordingEngine([]),
      aiConfig,
      sessionId: "session-researcher",
      useMemory: false,
    });
    const researcherCall = callsByRole("Researcher")[0];
    expect(researcherCall?.system).toContain("structured evidence brief");
    expect(researcherCall?.prompt).toContain("Produce the structured evidence brief");
    expect(brief.answer).toContain("**Findings**");

    mockedCallLlm.mockClear();
    await runAgents({
      question: "Review my previous answer.",
      mode: "examiner",
      engine: recordingEngine([]),
      aiConfig,
      sessionId: "session-examiner",
      useMemory: false,
      history: [
        { role: "user", content: "Why does speed matter?" },
        { role: "assistant", content: "Old answer [1]." },
      ],
    });
    const examinerCall = callsByRole("Examiner")[0];
    expect(examinerCall?.prompt).toContain("PREVIOUS ANSWER TO REVIEW:\nOld answer [1].");
    expect(examinerCall?.system).toContain("PREVIOUS ANSWER TO REVIEW");

    mockedCallLlm.mockClear();
    await runAgents({
      question: "Quiz me on speed.",
      mode: "examiner",
      engine: recordingEngine([]),
      aiConfig,
      sessionId: "session-quiz",
      useMemory: false,
    });
    const quizCall = callsByRole("Examiner")[0];
    expect(quizCall?.prompt).not.toContain("PREVIOUS ANSWER TO REVIEW:");
    expect(quizCall?.system).toContain("quiz");
  });

  it("verifies an existing answer on demand against its own passages", async () => {
    mockedCallLlm.mockImplementation(() =>
      Promise.resolve({
        text: JSON.stringify({
          summary: "One claim needs a citation.",
          issues: ["The second sentence is unsupported."],
          missing: [],
          corrections: ["Cite [1] or remove the sentence."],
        }),
        inputTokens: 12,
        outputTokens: 6,
        cacheReadTokens: 0,
        costUsd: null,
        latencyMs: 3,
        model: "test-model",
        provider: "test-provider",
      }),
    );

    const result = await verifyAnswer({
      question: "Why does speed matter?",
      answer: "Speed wins [1]. It always works.",
      passages,
      engine: "native",
      aiConfig,
    });

    const call = mockedCallLlm.mock.calls[0]?.[0];
    expect(call?.system).toContain("Examiner");
    expect(call?.prompt).toContain("SOURCE PASSAGES:\n[1] Test Book — Ch. 1");
    expect(call?.prompt).toContain("TUTOR ANSWER TO REVIEW:\nSpeed wins [1]. It always works.");
    expect(call?.prompt).toContain("QUOTE CHECK");
    expect(result.review).toMatchObject({
      summary: "One claim needs a citation.",
      issues: ["The second sentence is unsupported."],
      corrections: ["Cite [1] or remove the sentence."],
      revised: false,
    });
    expect(result.exam).toContain("**Issues**");
    expect(result.step).toMatchObject({
      agent: "examiner",
      action: "examine",
      engine: "native",
      usedInAnswer: false,
    });
    expect(result.step.refs).toHaveLength(1);
  });

  it("includes selected public MCP passages and trace steps in direct and team runs", async () => {
    const mcpRef: SourceRef = {
      sourceId: "mcp:context7",
      sourceTitle: "Context7 (public MCP)",
      chapter: 0,
      chapterTitle: "Library docs",
      section: "resolve-library-id → query-docs · /websites/tanstack_start",
      label: "MCP · Context7",
    };
    const mcpPassage: RetrievedPassage = {
      text: "TanStack Query mutations guide: useMutation updates and invalidates queries.",
      ref: mcpRef,
      score: 1,
      sourceId: "mcp:context7",
      chunkId: "mcp:context7:query-docs",
    };
    const mcpStep: TraceStep = {
      id: "step_mcp_context7",
      agent: "system",
      action: "mcp",
      engine: "native",
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: 42,
      refs: [mcpRef],
      memoryIds: [],
      remoteCalls: 1,
      detail: "Context7 · resolve-library-id → query-docs · /websites/tanstack_start",
      text: mcpPassage.text,
      usedInAnswer: true,
    };

    mockedCallLlm.mockClear();
    const direct = await runAgents({
      question: "How do mutations work?",
      mode: "tutor",
      engine: recordingEngine([]),
      aiConfig,
      sessionId: "session-mcp-direct",
      useMemory: false,
      mcpPassages: [mcpPassage],
      mcpSteps: [mcpStep],
    });
    const directCall = callsByRole("Tutor")[0];
    expect(directCall?.prompt).toContain("[1] Context7 (public MCP) — MCP · Context7");
    expect(directCall?.prompt).toContain("TanStack Query mutations guide");
    expect(directCall?.system).toContain(
      "Selected public MCP connectors are included in SOURCE PASSAGES",
    );
    expect(direct.passages.map((passage) => passage.sourceId)).toEqual([
      "mcp:context7",
      "src:test",
    ]);
    expect(direct.steps[0]).toEqual(mcpStep);
    expect(direct.steps.some((step) => step.action === "retrieve")).toBe(true);

    mockedCallLlm.mockClear();
    const team = await runAgents({
      question: "How do mutations work?",
      mode: "team",
      engine: recordingEngine([]),
      aiConfig,
      sessionId: "session-mcp-team",
      useMemory: false,
      mcpPassages: [mcpPassage],
      mcpSteps: [mcpStep],
    });
    expect(callsByRole("Researcher")[0]?.prompt).toContain("TanStack Query mutations guide");
    expect(callsByRole("Tutor")[0]?.prompt).toContain("TanStack Query mutations guide");
    expect(callsByRole("Examiner")[0]?.prompt).toContain("TanStack Query mutations guide");
    expect(callsByRole("Tutor")[0]?.system).toContain("public MCP connectors");
    expect(team.passages.map((passage) => passage.sourceId)).toContain("mcp:context7");
    expect(team.steps[0]).toEqual(mcpStep);
  });

  it("parses structured reviews from JSON, fences, or plain text", () => {
    expect(
      parseAgentReview(
        '```json\n{"summary":"Good.","issues":["A"],"missing":["B"],"corrections":["C"]}\n```',
      ),
    ).toEqual({
      summary: "Good.",
      issues: ["A"],
      missing: ["B"],
      corrections: ["C"],
      revised: false,
    });
    expect(parseAgentReview("Plain review text.")).toEqual({
      summary: "Plain review text.",
      issues: [],
      missing: [],
      corrections: [],
      revised: false,
    });
    expect(
      formatReviewMarkdown({
        summary: "Good.",
        issues: ["A"],
        missing: ["B"],
        corrections: ["C"],
        revised: false,
      }),
    ).toContain("**Suggested corrections**\n- C");
  });
});
