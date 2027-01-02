import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../context/llm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../context/llm")>();
  return { ...actual, callLlm: vi.fn() };
});

import { runAgents } from "../context/agents";
import { draftResearchPlan, parseResearchQueries } from "../context/deep";
import { callLlm, type LlmCallOptions } from "../context/llm";
import type { AiConfig } from "../ai/types";
import type {
  ContextEngine,
  RetrievedPassage,
  SourceRef,
  TraceStep,
} from "../context/types";

const aiConfig: AiConfig = {
  providerId: "deepseek",
  model: "deepseek-flash",
  apiKey: "test-key",
  baseUrl: "",
  remember: false,
};

function ref(chapter: number, label: string): SourceRef {
  return {
    sourceId: "src:guide",
    sourceTitle: "Test Book",
    chapter,
    chapterTitle: `Chapter ${chapter}`,
    label,
  };
}

function passage(chapter: number, label: string, text: string): RetrievedPassage {
  return {
    text,
    ref: ref(chapter, label),
    score: 1,
    sourceId: "src:guide",
    chunkId: `chunk-${chapter}`,
  };
}

const persistence = passage(1, "Ch. 1", "A checkpointer stores graph state snapshots per thread.");
const interrupts = passage(
  2,
  "Ch. 2",
  "interrupt() pauses a run and Command(resume=...) resumes it.",
);
const streaming = passage(3, "Ch. 3", "Streaming uses graph.stream with stream_mode updates.");
const production = passage(4, "Ch. 4", "Production uses PostgresSaver and a store.");

const QUESTION = "How do persistence, interrupts, and streaming fit together?";

const mockedCallLlm = vi.mocked(callLlm);

function callsByKind(): {
  plan: LlmCallOptions[];
  expand: LlmCallOptions[];
  dossier: LlmCallOptions[];
  answer: LlmCallOptions[];
} {
  const all = mockedCallLlm.mock.calls.map(([options]) => options);
  return {
    plan: all.filter(
      (options) =>
        (options.system ?? "").includes("research planner") &&
        !(options.system ?? "").includes("reviewing search results"),
    ),
    expand: all.filter((options) =>
      (options.system ?? "").includes("research planner reviewing search results"),
    ),
    dossier: all.filter((options) => (options.system ?? "").includes("research analyst")),
    answer: all.filter((options) =>
      (options.system ?? "").includes("final answer after a deep research"),
    ),
  };
}

interface EngineOptions {
  readonly queries: string[];
  readonly retrieveCalls: { query: string; limit?: number; maxChars?: number }[];
  readonly onRetrieve?: () => void;
  readonly webSources?: readonly { title: string; url: string }[];
}

function deepEngine(options: EngineOptions): ContextEngine {
  const byQuery: Record<string, RetrievedPassage[]> = {
    [QUESTION]: [persistence],
    "LangGraph persistence checkpointer": [interrupts],
    "LangGraph interrupts resume": [persistence, streaming],
    "LangGraph streaming updates": [production],
  };
  return {
    kind: "native",
    retrieve: (query, opts) => {
      options.retrieveCalls.push({
        query,
        ...(opts?.limit !== undefined ? { limit: opts.limit } : {}),
        ...(opts?.maxChars !== undefined ? { maxChars: opts.maxChars } : {}),
      });
      options.onRetrieve?.();
      return Promise.resolve(byQuery[query] ?? []);
    },
    remember: vi.fn((item) =>
      Promise.resolve({ ...item, id: "mem_written", createdAt: 1, engine: "native" as const }),
    ),
    recall: vi.fn(() => Promise.resolve([])),
    list: vi.fn(() => Promise.resolve([])),
    forget: vi.fn(() => Promise.resolve()),
  };
}

beforeEach(() => {
  mockedCallLlm.mockReset();
  mockedCallLlm.mockImplementation((options) => {
    const system = options.system ?? "";
    let text: string;
    let webSources: readonly { title: string; url: string }[] | undefined;
    if (system.includes("research planner reviewing search results")) {
      text = JSON.stringify({ queries: ["LangGraph streaming updates"] });
    } else if (system.includes("research planner")) {
      text = JSON.stringify({
        queries: ["LangGraph persistence checkpointer", "LangGraph interrupts resume"],
      });
    } else if (system.includes("research analyst")) {
      text =
        "## Persistence\n- Checkpointer stores snapshots [1].\n## Interrupts\n- interrupt() pauses and resumes [2].\n## Streaming\n- graph.stream emits updates [3].";
      webSources =
        options.webSearch === true
          ? [{ title: "LangGraph docs", url: "https://example.com/docs" }]
          : undefined;
    } else if (system.includes("final answer after a deep research")) {
      options.onText?.("Final ");
      options.onText?.("Final answer [1] [2].");
      text = "Final answer [1] [2].";
    } else {
      text = "unexpected call";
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
      ...(webSources !== undefined ? { webSources } : {}),
    });
  });
});

describe("deep research mode", () => {
  it("plans queries, searches each, drafts a dossier, and streams a cited synthesis", async () => {
    const retrieveCalls: { query: string; limit?: number; maxChars?: number }[] = [];
    const engine = deepEngine({ queries: [], retrieveCalls });
    const deltas: string[] = [];
    const result = await runAgents({
      question: QUESTION,
      mode: "deep",
      engine,
      aiConfig,
      sessionId: "deep-session",
      useMemory: true,
      history: [
        { role: "user", content: "What is a checkpointer?" },
        { role: "assistant", content: "It stores graph state snapshots per thread." },
      ],
      onAnswerText: (text) => deltas.push(text),
    });

    // Original question + 2 planned queries + 1 expansion query.
    expect(retrieveCalls.map((call) => call.query)).toEqual([
      QUESTION,
      "LangGraph persistence checkpointer",
      "LangGraph interrupts resume",
      "LangGraph streaming updates",
    ]);
    for (const call of retrieveCalls) {
      expect(call.limit).toBe(8);
      expect(call.maxChars).toBe(8000);
    }

    const calls = callsByKind();
    expect(calls.plan).toHaveLength(1);
    expect(calls.expand).toHaveLength(1);
    expect(calls.dossier).toHaveLength(1);
    expect(calls.answer).toHaveLength(1);
    expect(mockedCallLlm).toHaveBeenCalledTimes(4);

    // Planner sees the conversation history and original request.
    expect(calls.plan[0]?.prompt).toContain("CONVERSATION HISTORY:");
    expect(calls.plan[0]?.prompt).toContain("What is a checkpointer?");
    expect(calls.plan[0]?.prompt).toContain(`USER REQUEST:\n${QUESTION}`);

    // Dossier sees all merged, deduped passages with stable numbering.
    const dossierPrompt = calls.dossier[0]?.prompt ?? "";
    expect(dossierPrompt).toContain("[1] Test Book — Ch. 1");
    expect(dossierPrompt).toContain("[2] Test Book — Ch. 2");
    expect(dossierPrompt).toContain("[3] Test Book — Ch. 3");
    expect(dossierPrompt).toContain("[4] Test Book — Ch. 4");
    expect(dossierPrompt).toContain("interrupt() pauses a run");
    expect(dossierPrompt).toContain("RESEARCH QUERIES USED:");
    expect(dossierPrompt).toContain("LangGraph streaming updates");
    expect(calls.dossier[0]?.webSearch).toBeUndefined();

    // Synthesis sees the dossier, passages, history, and request; streams text.
    const answerPrompt = calls.answer[0]?.prompt ?? "";
    expect(answerPrompt).toContain("RESEARCH DOSSIER:");
    expect(answerPrompt).toContain("Checkpointer stores snapshots [1].");
    expect(answerPrompt).toContain("SOURCE PASSAGES:");
    expect(answerPrompt).toContain("[4] Test Book — Ch. 4");
    expect(answerPrompt).toContain("CONVERSATION HISTORY:");
    expect(answerPrompt).toContain(`USER REQUEST:\n${QUESTION}`);
    expect(calls.answer[0]?.system).toContain("executive answer");
    expect(calls.answer[0]?.system).toContain("```mermaid");
    expect(calls.answer[0]?.system).toContain("```chart");
    expect(calls.answer[0]?.system).toContain("line, bar, area, pie, scatter, radar");
    expect(calls.answer[0]?.system).toContain("never strings");
    expect(calls.answer[0]?.system).toContain("```formula");
    expect(calls.answer[0]?.system).toContain("Teaching equations");
    expect(typeof calls.answer[0]?.onText).toBe("function");
    expect(deltas).toEqual(["Final ", "Final answer [1] [2]."]);

    expect(result.answer).toBe("Final answer [1] [2].");
    expect(result.evidence).toContain("Checkpointer stores snapshots [1].");
    expect(result.passages.map((item) => item.chunkId)).toEqual([
      "chunk-1",
      "chunk-2",
      "chunk-3",
      "chunk-4",
    ]);
    expect(result.steps.map((step) => step.action)).toEqual([
      "plan",
      "retrieve",
      "retrieve",
      "retrieve",
      "expand",
      "retrieve",
      "dossier",
      "answer",
    ]);
    const planStep = result.steps.find((step) => step.action === "plan");
    expect(planStep?.text?.split("\n")).toEqual([
      QUESTION,
      "LangGraph persistence checkpointer",
      "LangGraph interrupts resume",
    ]);
    const expandStep = result.steps.find((step) => step.action === "expand");
    expect(expandStep?.text).toBe("LangGraph streaming updates");
    expect(result.steps.find((step) => step.action === "answer")?.usedInAnswer).toBe(true);
    expect(result.totals.inputTokens).toBe(40);
    expect(result.totals.outputTokens).toBe(20);
    expect(result.memoriesWritten).toEqual([]);
    expect(result.steps.some((step) => step.action === "recall")).toBe(false);
    expect(result.steps.some((step) => step.action === "remember")).toBe(false);
  });

  it("falls back to the original question when planning returns no usable queries", async () => {
    mockedCallLlm.mockImplementation((options) => {
      const system = options.system ?? "";
      const text = system.includes("research planner")
        ? JSON.stringify({ queries: [] })
        : system.includes("research analyst")
          ? "Dossier [1]."
          : "Answer [1].";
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
    const retrieveCalls: { query: string; limit?: number; maxChars?: number }[] = [];
    const result = await runAgents({
      question: QUESTION,
      mode: "deep",
      engine: deepEngine({ queries: [], retrieveCalls }),
      aiConfig,
      sessionId: "deep-fallback",
    });

    expect(retrieveCalls.map((call) => call.query)).toEqual([QUESTION]);
    expect(result.answer).toBe("Answer [1].");
    expect(result.steps.find((step) => step.action === "expand")?.text).toBe(
      "(no additional queries needed)",
    );
  });

  it("uses web search in the dossier stage and appends web sources to the answer", async () => {
    const retrieveCalls: { query: string; limit?: number; maxChars?: number }[] = [];
    const result = await runAgents({
      question: QUESTION,
      mode: "deep",
      engine: deepEngine({ queries: [], retrieveCalls }),
      aiConfig,
      sessionId: "deep-web",
      webSearch: true,
    });

    const calls = callsByKind();
    expect(calls.dossier[0]?.webSearch).toBe(true);
    expect(calls.dossier[0]?.system).toContain("Web search is enabled for this request");
    expect(calls.answer[0]?.webSearch).toBeUndefined();
    expect(calls.answer[0]?.system).toContain(
      "Web research may be included in the RESEARCH DOSSIER",
    );
    expect(result.answer).toContain("**Web sources**");
    expect(result.answer).toContain("https://example.com/docs");
  });

  it("stops between research stages when cancelled", async () => {
    const controller = new AbortController();
    const retrieveCalls: { query: string; limit?: number; maxChars?: number }[] = [];
    const engine = deepEngine({
      queries: [],
      retrieveCalls,
      onRetrieve: () => {
        controller.abort();
      },
    });

    await expect(
      runAgents({
        question: QUESTION,
        mode: "deep",
        engine,
        aiConfig,
        sessionId: "deep-abort",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(retrieveCalls).toHaveLength(1);
    expect(mockedCallLlm).toHaveBeenCalledTimes(1);
  });

  it("drafts an editable plan and runs an approved plan without calling the planner again", async () => {
    const plan = await draftResearchPlan({
      question: QUESTION,
      aiConfig,
      engineKind: "native",
    });
    expect(plan.queries).toEqual([
      "LangGraph persistence checkpointer",
      "LangGraph interrupts resume",
    ]);
    expect(plan.step.action).toBe("plan");
    expect(plan.step.text?.split("\n")[0]).toBe(QUESTION);

    mockedCallLlm.mockClear();
    const retrieveCalls: { query: string; limit?: number; maxChars?: number }[] = [];
    const result = await runAgents({
      question: QUESTION,
      mode: "deep",
      engine: deepEngine({ queries: [], retrieveCalls }),
      aiConfig,
      sessionId: "deep-approved-plan",
      researchPlan: { queries: ["LangGraph streaming updates"], step: plan.step },
    });

    expect(callsByKind().plan).toHaveLength(0);
    expect(callsByKind().expand).toHaveLength(1);
    expect(retrieveCalls.map((call) => call.query)).toEqual([
      QUESTION,
      "LangGraph streaming updates",
    ]);
    expect(result.steps[0]?.action).toBe("plan");
    expect(result.steps[0]?.inputTokens).toBe(10);
    expect(result.answer).toContain("Final answer");
  });

  it("prepends selected public MCP evidence and trace steps to deep research", async () => {
    const mcpRef: SourceRef = {
      sourceId: "mcp:context7",
      sourceTitle: "Context7 (public MCP)",
      chapter: 0,
      chapterTitle: "Library docs",
      section: "resolve-library-id → query-docs · /websites/tanstack_start",
      label: "MCP · Context7",
    };
    const mcpPassage: RetrievedPassage = {
      text: "TanStack Query mutations guide: useMutation updates cached queries.",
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
      latencyMs: 18,
      refs: [mcpRef],
      memoryIds: [],
      remoteCalls: 1,
      detail: "Context7 · resolve-library-id → query-docs · /websites/tanstack_start",
      text: mcpPassage.text,
      usedInAnswer: true,
    };
    const result = await runAgents({
      question: QUESTION,
      mode: "deep",
      engine: deepEngine({ queries: [], retrieveCalls: [] }),
      aiConfig,
      sessionId: "deep-mcp",
      mcpPassages: [mcpPassage],
      mcpSteps: [mcpStep],
    });
    const calls = callsByKind();
    expect(calls.dossier[0]?.prompt).toContain("[1] Context7 (public MCP) — MCP · Context7");
    expect(calls.dossier[0]?.prompt).toContain("TanStack Query mutations guide");
    expect(calls.dossier[0]?.system).toContain(
      "Selected public MCP connectors are included in SOURCE PASSAGES",
    );
    expect(calls.answer[0]?.prompt).toContain("TanStack Query mutations guide");
    expect(result.passages[0]?.sourceId).toBe("mcp:context7");
    expect(result.passages.some((passage) => passage.sourceId === "src:guide")).toBe(true);
    expect(result.steps[0]).toEqual(mcpStep);
  });

  it("parses planned queries from JSON or line lists, dedupes, and caps them", () => {
    expect(
      parseResearchQueries(
        '```json\n{"queries":["  alpha beta  ","Alpha Beta","gamma","delta","epsilon"]}\n```',
        3,
      ),
    ).toEqual(["alpha beta", "gamma", "delta"]);
    expect(parseResearchQueries("- first query\n2. second query\n\nthird query", 2)).toEqual([
      "first query",
      "second query",
    ]);
    expect(parseResearchQueries("", 3)).toEqual([]);
  });
});
