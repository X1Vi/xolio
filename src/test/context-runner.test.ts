import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BenchQuestion, ContextConfig, TraceStep } from "../context/types";
import type { AiConfig } from "../ai/types";

const mocks = vi.hoisted(() => {
  return {
    runAgents: vi.fn(),
    listIndexSummaries: vi.fn(),
    putBenchBatch: vi.fn(),
    putBenchRun: vi.fn(),
  };
});

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
}));

vi.mock("../context/agents", () => ({ runAgents: mocks.runAgents }));

vi.mock("../context/store", () => ({
  listIndexSummaries: mocks.listIndexSummaries,
  putBenchBatch: mocks.putBenchBatch,
  putBenchRun: mocks.putBenchRun,
  deleteMemory: vi.fn(),
  listMemories: vi.fn(() => Promise.resolve([])),
  putMemory: vi.fn(),
}));

import { runBenchmark } from "../context/bench/runner";
import { totalsFromSteps } from "../context/trace";

const aiConfig: AiConfig = {
  providerId: "openai",
  model: "gpt-4o-mini",
  apiKey: "test-key",
  baseUrl: "",
  remember: false,
};

const mekoContext: ContextConfig = {
  engine: "meko",
  mekoApiKey: "meko-test-key",
  mekoAccountId: "account-test",
  mekoDatapackId: "dp-test",
  mekoProxyUrl: "",
  profileId: "profile-test",
  mekoPrepared: {},
};

const nativeContext: ContextConfig = {
  ...mekoContext,
  engine: "native",
  mekoApiKey: "",
  mekoDatapackId: "",
};

const question: BenchQuestion = {
  id: "q01",
  question: "What matters in war?",
  expectedSources: [{ chapter: 1 }],
  expectedPoints: ["alpha beta"],
  difficulty: "single-chapter",
};

function stubAgentResult(options: {
  engine: { kind: "native" | "meko" };
  question: string;
  sourceIds?: readonly string[];
}) {
  const story: TraceStep["refs"][number] = {
    sourceId: "source:1",
    sourceTitle: "Test Book",
    chapter: 1,
    chapterTitle: "Chapter One",
    label: "Ch. 1",
  };
  const steps: TraceStep[] = [
    {
      id: "step_1",
      agent: "researcher",
      action: "retrieve",
      engine: options.engine.kind,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: 5,
      refs: [story],
      memoryIds: [],
      remoteCalls: 0,
    },
    {
      id: "step_2",
      agent: "tutor",
      action: "answer",
      engine: options.engine.kind,
      model: "gpt-4o-mini",
      inputTokens: 100,
      outputTokens: 20,
      latencyMs: 20,
      costUsd: 0.000027,
      refs: [story],
      memoryIds: [],
      remoteCalls: 0,
      usedInAnswer: true,
    },
  ];
  return {
    question: options.question,
    answer: "alpha beta are essential [Ch. 1]",
    evidence: "evidence",
    passages: [{ text: "alpha beta passage", ref: story, score: 1, sourceId: "source:1" }],
    steps,
    totals: totalsFromSteps(steps),
    engine: options.engine.kind,
    memoriesWritten: [],
  };
}

describe("benchmark runner orchestration", () => {
  beforeEach(() => {
    mocks.runAgents.mockReset();
    mocks.listIndexSummaries.mockReset();
    mocks.putBenchBatch.mockReset();
    mocks.putBenchRun.mockReset();
    mocks.listIndexSummaries.mockResolvedValue([
      {
        sourceId: "source:1",
        sourceKind: "book",
        format: "markdown",
        title: "Test Book",
        contentHash: "hash",
        builtAt: 1,
        chapterCount: 1,
        chunkCount: 1,
        charCount: 100,
        chapterTitles: ["Chapter One"],
      },
    ]);
    mocks.putBenchBatch.mockResolvedValue(undefined);
    mocks.putBenchRun.mockResolvedValue(undefined);
    mocks.runAgents.mockImplementation((options: Parameters<typeof stubAgentResult>[0]) =>
      Promise.resolve(stubAgentResult(options)),
    );
  });

  it("runs A/B/C with shared-memory sessions, persists each run, and scores results", async () => {
    const outcome = await runBenchmark({
      questions: [question],
      variants: ["A", "B", "C"],
      runs: 1,
      engineB: "meko",
      aiConfig,
      contextConfig: mekoContext,
      judge: false,
      cleanupMemories: false,
    });

    expect(mocks.runAgents).toHaveBeenCalledTimes(3);
    const calls = mocks.runAgents.mock.calls.map(
      ([options]) =>
        options as {
          engine: { kind: string };
          useMemory: boolean;
          sessionId: string;
          strictSession: boolean;
          mode: string;
        },
    );
    expect(calls.map((call) => call.engine.kind)).toEqual(["native", "meko", "native"]);
    expect(calls.map((call) => call.useMemory)).toEqual([false, true, true]);
    expect(calls.every((call) => call.strictSession)).toBe(true);
    expect(calls.every((call) => call.mode === "team")).toBe(true);
    expect(calls[0]?.sessionId).toContain(":A");
    expect(calls[1]?.sessionId).toContain(":B");
    expect(calls[2]?.sessionId).toContain(":C");

    expect(mocks.putBenchBatch).toHaveBeenCalledTimes(1);
    const batch = mocks.putBenchBatch.mock.calls[0]?.[0] as {
      id: string;
      variants: string[];
      runs: number;
      questionIds: string[];
      engineB: string;
    };
    expect(batch.variants).toEqual(["A", "B", "C"]);
    expect(batch.runs).toBe(1);
    expect(batch.questionIds).toEqual(["q01"]);
    expect(batch.engineB).toBe("meko");
    expect(calls[0]?.sessionId).toBe(`bench:${batch.id}:A`);

    expect(mocks.putBenchRun).toHaveBeenCalledTimes(3);
    expect(outcome.runs).toHaveLength(3);
    expect(outcome.errors).toEqual([]);
    expect(outcome.stopReason).toBeNull();
    for (const record of outcome.runs) {
      expect(record.questionId).toBe("q01");
      expect(record.batchId).toBe(batch.id);
      expect(record.provider).toBe("openai");
      expect(record.model).toBe("gpt-4o-mini");
      expect(record.inputTokens).toBe(100);
      expect(record.outputTokens).toBe(20);
      expect(record.costUsd).toBe(0.000027);
      expect(record.latencyMs).toBe(25);
      expect(record.hitK).toBe(1);
      expect(record.recallK).toBe(1);
      expect(record.quality).toBe(100);
      expect(record.retrievedRefs).toEqual([{ chapter: 1, title: "Chapter One" }]);
      expect(record.answer).toContain("alpha beta");
    }
    expect(outcome.runs.map((record) => record.variant)).toEqual(["A", "B", "C"]);
    expect(outcome.runs.map((record) => record.engine)).toEqual(["native", "meko", "native"]);
  });

  it("interleaves variant order across runs while keeping per-variant sessions", async () => {
    const outcome = await runBenchmark({
      questions: [question],
      variants: ["A", "B"],
      runs: 2,
      engineB: "native",
      aiConfig,
      contextConfig: nativeContext,
      judge: false,
      cleanupMemories: false,
    });
    const calls = mocks.runAgents.mock.calls.map(
      ([options]) =>
        options as {
          useMemory: boolean;
          sessionId: string;
        },
    );
    expect(calls.map((call) => call.useMemory)).toEqual([false, true, true, false]);
    const batch = mocks.putBenchBatch.mock.calls[0]?.[0] as { id: string };
    expect(calls.map((call) => call.sessionId)).toEqual([
      `bench:${batch.id}:A`,
      `bench:${batch.id}:B`,
      `bench:${batch.id}:B`,
      `bench:${batch.id}:A`,
    ]);
    expect(outcome.runs).toHaveLength(4);
    expect(outcome.runs.map((record) => record.run)).toEqual([1, 1, 2, 2]);
  });

  it("refuses Meko variants without Meko credentials and oversized plans", async () => {
    await expect(
      runBenchmark({
        questions: [question],
        variants: ["B"],
        runs: 1,
        engineB: "meko",
        aiConfig,
        contextConfig: nativeContext,
        judge: false,
        cleanupMemories: false,
      }),
    ).rejects.toMatchObject({ code: "NO_MEKO_CONFIG" });
    expect(mocks.putBenchBatch).not.toHaveBeenCalled();

    const many: BenchQuestion[] = Array.from({ length: 60 }, (_, index) => ({
      ...question,
      id: `q${index}`,
    }));
    await expect(
      runBenchmark({
        questions: many,
        variants: ["A", "B"],
        runs: 50,
        engineB: "native",
        aiConfig,
        contextConfig: nativeContext,
        judge: false,
        cleanupMemories: false,
      }),
    ).rejects.toThrow(/5,000/);
  });

  it("records failed runs and stops after consecutive errors", async () => {
    mocks.runAgents.mockRejectedValue(new Error("provider down"));
    const outcome = await runBenchmark({
      questions: [question, { ...question, id: "q02" }, { ...question, id: "q03" }],
      variants: ["A"],
      runs: 2,
      engineB: "native",
      aiConfig,
      contextConfig: nativeContext,
      judge: false,
      cleanupMemories: false,
    });
    expect(outcome.runs).toHaveLength(3);
    expect(outcome.runs.every((record) => record.error === "provider down")).toBe(true);
    expect(outcome.errors).toHaveLength(3);
    expect(outcome.stopReason).toContain("3 consecutive errors");
    expect(mocks.putBenchRun).toHaveBeenCalledTimes(3);
  });
});
