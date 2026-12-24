import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
}));
import { variantEngineKind } from "../context/bench/runner";
import {
  computeVariantStats,
  heuristicQuality,
  matchExpectedSource,
  median,
  percentile,
  retrievalMetrics,
  savingsPercent,
  statsByDifficulty,
  summarizeRuns,
} from "../context/bench/score";
import { parseBenchQuestions, THEME08_MARKDOWN, THEME08_QUESTIONS } from "../context/bench/theme08";
import {
  estimateBatchCost,
  estimateCostUsd,
  getModelPrice,
  savePriceOverride,
} from "../context/pricing";
import type { BenchQuestion, BenchRunRecord } from "../context/types";
import { csvCell, formatBytes, formatMs, isAbortError, toCsv } from "../lab/format";

const customMarkdown = [
  "## Q07 — Custom question",
  "**Difficulty:** cross-chapter",
  "**Question:** Why does the plan compare two chapters?",
  "**Sources:** 2 | Chapter Two | Section 2.1; 5",
  "**Key points:**",
  "- Compare the two principles clearly",
  "- Note the practical consequence",
  "",
  "## Q08 — Broken entry",
  "**Question:** Missing difficulty should be skipped.",
].join("\n");

function makeQuestion(overrides: Partial<BenchQuestion> = {}): BenchQuestion {
  return {
    id: "q01",
    question: "What does the book say?",
    expectedSources: [{ chapter: 1 }, { chapter: 2, section: "Section B" }],
    expectedPoints: ["Prolonged war depletes treasure"],
    difficulty: "single-chapter",
    ...overrides,
  };
}

let nextRunId = 0;

function makeRun(overrides: Partial<BenchRunRecord> = {}): BenchRunRecord {
  nextRunId += 1;
  return {
    id: `run_${nextRunId}`,
    batchId: "batch_1",
    questionId: "q01",
    variant: "A",
    run: 1,
    engine: "native",
    provider: "openai",
    model: "gpt-4o-mini",
    question: "What does the book say?",
    inputTokens: 1000,
    outputTokens: 200,
    cacheReadTokens: 100,
    costUsd: 0.01,
    latencyMs: 500,
    hitK: 1,
    recallK: 0.5,
    quality: 80,
    answer: "Answer [Ch. 1]",
    retrievedRefs: [{ chapter: 1, title: "One" }],
    steps: [],
    remoteCalls: 0,
    createdAt: 1,
    ...overrides,
  };
}

describe("theme 08 question set", () => {
  it("parses all 20 questions with sources, points, and the expected difficulty mix", () => {
    expect(THEME08_QUESTIONS).toHaveLength(20);
    expect(THEME08_QUESTIONS.map((question) => question.id)).toEqual(
      Array.from({ length: 20 }, (_, index) => `q${String(index + 1).padStart(2, "0")}`),
    );
    for (const question of THEME08_QUESTIONS) {
      expect(question.question.length).toBeGreaterThan(10);
      expect(question.expectedSources.length).toBeGreaterThan(0);
      expect(question.expectedPoints.length).toBeGreaterThan(0);
      expect(["single-chapter", "cross-chapter", "conceptual"]).toContain(question.difficulty);
    }
    const counts = { "single-chapter": 0, "cross-chapter": 0, conceptual: 0 };
    for (const question of THEME08_QUESTIONS) counts[question.difficulty] += 1;
    expect(counts).toEqual({ "single-chapter": 8, "cross-chapter": 8, conceptual: 4 });
    expect(THEME08_MARKDOWN).toContain("Theme 08");
  });

  it("parses custom markdown question blocks and skips malformed blocks", () => {
    const questions = parseBenchQuestions(customMarkdown);
    expect(questions).toHaveLength(1);
    expect(questions[0]).toEqual({
      id: "q07",
      question: "Why does the plan compare two chapters?",
      expectedSources: [
        { chapter: 2, title: "Chapter Two", section: "Section 2.1" },
        { chapter: 5 },
      ],
      expectedPoints: ["Compare the two principles clearly", "Note the practical consequence"],
      difficulty: "cross-chapter",
    });
  });
});

describe("benchmark scoring", () => {
  it("matches expected sources by chapter, section, or title keyword", () => {
    expect(matchExpectedSource({ chapter: 2 }, { chapter: 2, title: "Waging War" })).toBe(true);
    expect(matchExpectedSource({ chapter: 2 }, { chapter: 3 })).toBe(false);
    expect(
      matchExpectedSource(
        { chapter: 2, section: "Section B" },
        { chapter: 2, section: "Detailed Section B notes" },
      ),
    ).toBe(true);
    expect(matchExpectedSource({ chapter: 2, section: "B" }, { chapter: 2 })).toBe(false);
    expect(
      matchExpectedSource({ chapter: 0, title: "Laying Plans" }, { chapter: 9, title: "Plans" }),
    ).toBe(true);
    expect(matchExpectedSource({ chapter: 0, title: "Plans" }, { chapter: 9, title: "War" })).toBe(
      false,
    );
  });

  it("computes hit@k and recall@k", () => {
    const question = makeQuestion();
    expect(retrievalMetrics(question, [{ chapter: 1 }])).toEqual({
      hitK: 1,
      recallK: 0.5,
      matched: 1,
      total: 2,
    });
    expect(retrievalMetrics(question, [])).toEqual({
      hitK: 0,
      recallK: 0,
      matched: 0,
      total: 2,
    });
    expect(
      retrievalMetrics(question, [{ chapter: 1 }, { chapter: 2, section: "Section B extra" }]),
    ).toMatchObject({ hitK: 1, recallK: 1, matched: 2 });
    expect(retrievalMetrics(makeQuestion({ expectedSources: [] }), [])).toEqual({
      hitK: 1,
      recallK: 1,
      matched: 0,
      total: 0,
    });
  });

  it("scores deterministic keyword coverage from 0 to 100", () => {
    const question = makeQuestion();
    expect(heuristicQuality(question, "Prolonged war depletes treasure and resources.")).toBe(100);
    expect(heuristicQuality(question, "Only prolonged matters here.")).toBe(33);
    expect(heuristicQuality(question, "Nothing relevant.")).toBe(0);
    expect(heuristicQuality(makeQuestion({ expectedPoints: [] }), "Some answer")).toBe(50);
    expect(heuristicQuality(makeQuestion({ expectedPoints: [] }), "")).toBe(0);
  });

  it("computes percentiles, medians, and savings percentages", () => {
    expect(percentile([], 0.5)).toBe(0);
    expect(percentile([10, 20, 30, 40], 0)).toBe(10);
    expect(percentile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(percentile([10, 20, 30, 40], 1)).toBe(40);
    expect(percentile([10, 20, 30, 40], 0.95)).toBe(38.5);
    expect(median([40, 10, 30, 20])).toBe(25);
    expect(median([])).toBe(0);
    expect(savingsPercent(100, 70)).toBe(30);
    expect(savingsPercent(100, 130)).toBe(-30);
    expect(savingsPercent(0, 20)).toBeNull();
  });

  it("aggregates variant stats, summaries, and per-difficulty rows", () => {
    const runs: BenchRunRecord[] = [
      makeRun({ variant: "A", inputTokens: 1000, outputTokens: 200, latencyMs: 500, quality: 60 }),
      makeRun({
        variant: "A",
        inputTokens: 2000,
        outputTokens: 300,
        latencyMs: 1500,
        quality: 80,
        costUsd: 0.03,
      }),
      makeRun({
        variant: "A",
        inputTokens: 0,
        outputTokens: 0,
        costUsd: null,
        latencyMs: 10,
        error: "boom",
        quality: 0,
      }),
      makeRun({
        variant: "B",
        engine: "meko",
        inputTokens: 500,
        outputTokens: 100,
        latencyMs: 900,
        quality: 90,
        costUsd: 0.005,
      }),
    ];
    const stats = computeVariantStats(runs);
    expect(stats.map((entry) => entry.variant)).toEqual(["A", "B"]);
    const a = stats[0];
    expect(a?.count).toBe(3);
    expect(a?.errors).toBe(1);
    expect(a?.meanInputTokens).toBe(1500);
    expect(a?.medianInputTokens).toBe(1500);
    expect(a?.p95InputTokens).toBe(1950);
    expect(a?.meanOutputTokens).toBe(250);
    expect(a?.meanLatencyMs).toBe(1000);
    expect(a?.p50LatencyMs).toBe(1000);
    expect(a?.p95LatencyMs).toBe(1450);
    expect(a?.meanCostUsd).toBe(0.02);
    expect(a?.quality).toBe(70);
    const b = stats[1];
    expect(b?.engine).toBe("meko");
    expect(b?.meanInputTokens).toBe(500);
    expect(b?.quality).toBe(90);
    expect(b?.meanCostUsd).toBe(0.005);
    expect(savingsPercent(a?.meanInputTokens ?? 0, b?.meanInputTokens ?? 0)).toBe(66.67);

    const summary = summarizeRuns(runs);
    expect(summary[0]).toMatchObject({
      variant: "A",
      count: 3,
      errors: 1,
      avgInputTokens: 1500,
      avgOutputTokens: 250,
      avgLatencyMs: 1000,
      avgQuality: 70,
      avgCostUsd: 0.02,
    });
    expect(summary[1]).toMatchObject({
      variant: "B",
      engine: "meko",
      avgInputTokens: 500,
      avgQuality: 90,
    });

    const questions: BenchQuestion[] = [
      makeQuestion({ id: "q01", difficulty: "single-chapter" }),
      makeQuestion({ id: "q02", difficulty: "conceptual" }),
    ];
    const byDifficulty = statsByDifficulty(
      [makeRun({ questionId: "q01" }), makeRun({ questionId: "q02", quality: 40 })],
      questions,
    );
    expect(byDifficulty.A.map((row) => row.difficulty)).toEqual(["single-chapter", "conceptual"]);
    expect(byDifficulty.A[0]?.meanQuality).toBe(80);
    expect(byDifficulty.A[1]?.meanQuality).toBe(40);
    expect(byDifficulty.B).toEqual([]);
  });

  it("maps benchmark variants to engines", () => {
    expect(variantEngineKind("A", "native")).toBe("native");
    expect(variantEngineKind("A", "meko")).toBe("native");
    expect(variantEngineKind("B", "native")).toBe("native");
    expect(variantEngineKind("B", "meko")).toBe("meko");
    expect(variantEngineKind("C", "meko")).toBe("native");
    expect(variantEngineKind("C", "native")).toBe("meko");
  });
});

describe("pricing and lab formatting", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("estimates costs from the built-in table and handles cache reads", () => {
    expect(getModelPrice("deepseek-flash")).toBeDefined();
    expect(getModelPrice("unknown-model")).toBeUndefined();
    expect(
      estimateCostUsd("deepseek-flash", { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
    ).toBe(0.7);
    expect(
      estimateCostUsd("deepseek-flash", {
        inputTokens: 1_000_000,
        outputTokens: 0,
        cacheReadTokens: 500_000,
      }),
    ).toBe(0.154);
    expect(estimateCostUsd("unknown-model", { inputTokens: 10, outputTokens: 10 })).toBeNull();
    expect(
      estimateBatchCost({
        model: "gpt-4o-mini",
        calls: 10,
        inputTokensPerCall: 1000,
        outputTokensPerCall: 500,
      }),
    ).toBe(0.0045);
  });

  it("stores and clears per-model price overrides in localStorage", () => {
    savePriceOverride("my-custom-model", { inputPerM: 1, cachedInputPerM: 0.5, outputPerM: 2 });
    expect(getModelPrice("my-custom-model")).toEqual({
      inputPerM: 1,
      cachedInputPerM: 0.5,
      outputPerM: 2,
    });
    expect(
      estimateCostUsd("provider/my-custom-model", {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      }),
    ).toBe(3);
    savePriceOverride("my-custom-model", null);
    expect(getModelPrice("my-custom-model")).toBeUndefined();
    savePriceOverride("negative", { inputPerM: -5, outputPerM: -2 });
    expect(getModelPrice("negative")).toEqual({ inputPerM: 0, outputPerM: 0 });
  });

  it("formats durations, bytes, CSV cells, and abort errors", () => {
    expect(formatMs(450)).toBe("450 ms");
    expect(formatMs(1500)).toBe("1.50 s");
    expect(formatMs(90_000)).toBe("1.5 min");
    expect(formatMs(Number.NaN)).toBe("—");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('a,b "quoted"')).toBe('"a,b ""quoted"""');
    expect(csvCell(null)).toBe("");
    expect(
      toCsv([
        ["a", "b"],
        ["1", "2,3"],
      ]),
    ).toBe('a,b\r\n1,"2,3"');
    expect(isAbortError(new DOMException("stop", "AbortError"))).toBe(true);
    expect(isAbortError(new Error("boom"))).toBe(false);
  });
});
