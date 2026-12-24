import type { AiConfig } from "../../ai/types";
import { callLlm, parseJsonFromText } from "../llm";
import type { BenchQuestion, BenchRunRecord, BenchVariant, EngineKind } from "../types";

export interface RetrievedRefSummary {
  readonly chapter: number;
  readonly section?: string;
  readonly title?: string;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function matchExpectedSource(
  expected: BenchQuestion["expectedSources"][number],
  ref: RetrievedRefSummary,
): boolean {
  if (expected.title !== undefined && expected.title.trim() !== "") {
    const wanted = normalize(expected.title);
    const title = normalize(ref.title ?? "");
    const section = normalize(ref.section ?? "");
    const titleMatch = title !== "" && (title.includes(wanted) || wanted.includes(title));
    const sectionMatch = section !== "" && (section.includes(wanted) || wanted.includes(section));
    return wanted !== "" && (titleMatch || sectionMatch);
  }
  if (expected.chapter !== ref.chapter) return false;
  if (expected.section !== undefined && expected.section.trim() !== "") {
    return normalize(ref.section ?? "").includes(normalize(expected.section));
  }
  return true;
}

export interface RetrievalMetrics {
  readonly hitK: number;
  readonly recallK: number;
  readonly matched: number;
  readonly total: number;
}

export function retrievalMetrics(
  question: BenchQuestion,
  retrievedRefs: readonly RetrievedRefSummary[],
): RetrievalMetrics {
  const total = question.expectedSources.length;
  if (total === 0) return { hitK: 1, recallK: 1, matched: 0, total: 0 };
  let matched = 0;
  for (const expected of question.expectedSources) {
    if (retrievedRefs.some((ref) => matchExpectedSource(expected, ref))) matched += 1;
  }
  return {
    hitK: matched > 0 ? 1 : 0,
    recallK: matched / total,
    matched,
    total,
  };
}

const POINT_STOP_WORDS = new Set([
  "the",
  "and",
  "that",
  "with",
  "this",
  "from",
  "into",
  "when",
  "what",
  "have",
  "must",
  "not",
  "are",
  "his",
  "her",
  "its",
  "their",
  "they",
  "them",
  "for",
  "but",
  "can",
  "only",
  "than",
  "then",
  "also",
  "more",
  "most",
  "such",
  "over",
  "like",
  "about",
  "against",
  "through",
  "while",
]);

function pointKeywords(point: string): string[] {
  const words = normalize(point)
    .split(" ")
    .filter((word) => word.length >= 4 && !POINT_STOP_WORDS.has(word));
  const unique = [...new Set(words)];
  return unique.slice(0, 6);
}

/** Deterministic keyword-coverage score (0–100), used when no LLM judge is enabled. */
export function heuristicQuality(question: BenchQuestion, answerText: string): number {
  const answer = normalize(answerText);
  if (question.expectedPoints.length === 0) return answer.length > 0 ? 50 : 0;
  let total = 0;
  for (const point of question.expectedPoints) {
    const keywords = pointKeywords(point);
    if (keywords.length === 0) {
      total += 1;
      continue;
    }
    const hits = keywords.filter((keyword) => answer.includes(keyword)).length;
    total += hits / keywords.length;
  }
  const score = (total / question.expectedPoints.length) * 100;
  return Math.round(Math.max(0, Math.min(100, score)));
}

export interface JudgeResult {
  readonly score: number;
  readonly matched: readonly string[];
  readonly missing: readonly string[];
  readonly notes: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly latencyMs: number;
}

interface JudgePayload {
  readonly score?: unknown;
  readonly matched?: unknown;
  readonly missing?: unknown;
  readonly notes?: unknown;
}

/** Optional LLM judge: grades answer coverage of the key points (independent of agent cost). */
export async function gradeAnswerWithLlm(options: {
  readonly question: BenchQuestion;
  readonly answerText: string;
  readonly aiConfig: AiConfig;
  readonly signal?: AbortSignal;
}): Promise<JudgeResult> {
  const { question, answerText, aiConfig } = options;
  const prompt = [
    "You are grading a reader's answer to a book-comprehension question.",
    "Score from 0 to 100 based on how many reference key points the answer correctly captures, whether it avoids unsupported claims, and whether it is clear.",
    "Give 90–100 only if essentially all key points are covered accurately.",
    "Return ONLY JSON with keys: score (number), matched (array of strings, which key points are covered), missing (array of strings, uncovered key points), notes (one short sentence).",
    "",
    `QUESTION:\n${question.question}`,
    `REFERENCE KEY POINTS:\n${question.expectedPoints.map((point, index) => `${index + 1}. ${point}`).join("\n")}`,
    `ANSWER:\n${answerText}`,
  ].join("\n\n");
  const result = await callLlm({
    config: aiConfig,
    prompt,
    maxOutputTokens: 450,
    temperature: 0,
    ...(options.signal !== undefined ? { abortSignal: options.signal } : {}),
  });
  const parsed = parseJsonFromText(result.text) as JudgePayload | null;
  const rawScore = parsed?.score;
  const scoreNumber =
    typeof rawScore === "number"
      ? rawScore
      : typeof rawScore === "string" && Number.isFinite(Number(rawScore))
        ? Number(rawScore)
        : Number.NaN;
  const score = Number.isFinite(scoreNumber)
    ? Math.max(0, Math.min(100, Math.round(scoreNumber)))
    : heuristicQuality(question, answerText);
  const asStrings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  return {
    score,
    matched: asStrings(parsed?.matched),
    missing: asStrings(parsed?.missing),
    notes:
      typeof parsed?.notes === "string"
        ? parsed.notes
        : parsed === null
          ? "Judge reply was not valid JSON; used keyword score."
          : "",
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    costUsd: result.costUsd,
    latencyMs: result.latencyMs,
  };
}

/** Linear-interpolated percentile of an ascending-sorted array (p in 0..1). */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const clamped = Math.max(0, Math.min(1, p));
  const rank = (sorted.length - 1) * clamped;
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const lowValue = sorted[lower] ?? 0;
  const highValue = sorted[upper] ?? lowValue;
  return lowValue + (highValue - lowValue) * (rank - lower);
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return percentile(
    [...values].sort((a, b) => a - b),
    0.5,
  );
}

/** % reduction from baseline to treatment (positive means treatment used fewer). */
export function savingsPercent(baseline: number, treatment: number): number | null {
  if (!Number.isFinite(baseline) || baseline <= 0) return null;
  return Math.round(((baseline - treatment) / baseline) * 10_000) / 100;
}

export interface VariantStats {
  readonly variant: BenchVariant;
  readonly engine: EngineKind;
  readonly count: number;
  readonly errors: number;
  readonly meanInputTokens: number;
  readonly medianInputTokens: number;
  readonly p50InputTokens: number;
  readonly p95InputTokens: number;
  readonly meanOutputTokens: number;
  readonly medianOutputTokens: number;
  readonly meanCacheReadTokens: number;
  readonly meanCostUsd: number | null;
  readonly meanLatencyMs: number;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
  readonly hitK: number;
  readonly recallK: number;
  readonly quality: number;
  readonly meanRemoteCalls: number;
  readonly meanJudgeInputTokens: number;
  readonly meanJudgeOutputTokens: number;
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function computeVariantStats(runs: readonly BenchRunRecord[]): VariantStats[] {
  const order: BenchVariant[] = ["A", "B", "C"];
  const variants = order.filter((variant) => runs.some((run) => run.variant === variant));
  const stats: VariantStats[] = [];
  for (const variant of variants) {
    const list = runs.filter((run) => run.variant === variant);
    const ok = list.filter((run) => run.error === undefined);
    const inputs = ok.map((run) => run.inputTokens);
    const outputs = ok.map((run) => run.outputTokens);
    const latencies = ok.map((run) => run.latencyMs).sort((a, b) => a - b);
    const costs = ok.map((run) => run.costUsd).filter((cost): cost is number => cost !== null);
    stats.push({
      variant,
      engine: list[0]?.engine ?? "native",
      count: list.length,
      errors: list.length - ok.length,
      meanInputTokens: Math.round(mean(inputs)),
      medianInputTokens: Math.round(median(inputs)),
      p50InputTokens: Math.round(percentile(inputs, 0.5)),
      p95InputTokens: Math.round(percentile(inputs, 0.95)),
      meanOutputTokens: Math.round(mean(outputs)),
      medianOutputTokens: Math.round(median(outputs)),
      meanCacheReadTokens: Math.round(mean(ok.map((run) => run.cacheReadTokens))),
      meanCostUsd: costs.length > 0 ? round(mean(costs), 6) : null,
      meanLatencyMs: Math.round(mean(latencies)),
      p50LatencyMs: Math.round(percentile(latencies, 0.5)),
      p95LatencyMs: Math.round(percentile(latencies, 0.95)),
      hitK: round(mean(ok.map((run) => run.hitK)), 3),
      recallK: round(mean(ok.map((run) => run.recallK)), 3),
      quality: round(mean(ok.map((run) => run.quality)), 1),
      meanRemoteCalls: round(mean(ok.map((run) => run.remoteCalls)), 2),
      meanJudgeInputTokens: Math.round(mean(ok.map((run) => run.judgeInputTokens ?? 0))),
      meanJudgeOutputTokens: Math.round(mean(ok.map((run) => run.judgeOutputTokens ?? 0))),
    });
  }
  return stats;
}

export interface DifficultyStats {
  readonly difficulty: BenchQuestion["difficulty"];
  readonly count: number;
  readonly meanInputTokens: number;
  readonly meanQuality: number;
  readonly hitK: number;
  readonly recallK: number;
}

export function statsByDifficulty(
  runs: readonly BenchRunRecord[],
  questions: readonly BenchQuestion[],
): Record<BenchVariant, DifficultyStats[]> {
  const difficulties: BenchQuestion["difficulty"][] = [
    "single-chapter",
    "cross-chapter",
    "conceptual",
  ];
  const questionById = new Map(questions.map((question) => [question.id, question]));
  const result = {} as Record<BenchVariant, DifficultyStats[]>;
  for (const variant of ["A", "B", "C"] as const) {
    const rows: DifficultyStats[] = [];
    const variantRuns = runs.filter((run) => run.variant === variant && run.error === undefined);
    for (const difficulty of difficulties) {
      const list = variantRuns.filter(
        (run) => questionById.get(run.questionId)?.difficulty === difficulty,
      );
      if (list.length === 0) continue;
      rows.push({
        difficulty,
        count: list.length,
        meanInputTokens: Math.round(mean(list.map((run) => run.inputTokens))),
        meanQuality: round(mean(list.map((run) => run.quality)), 1),
        hitK: round(mean(list.map((run) => run.hitK)), 3),
        recallK: round(mean(list.map((run) => run.recallK)), 3),
      });
    }
    result[variant] = rows;
  }
  return result;
}

export interface VariantSummary {
  readonly variant: BenchVariant;
  readonly engine: EngineKind;
  readonly count: number;
  readonly errors: number;
  readonly avgInputTokens: number;
  readonly avgOutputTokens: number;
  readonly avgCacheReadTokens: number;
  readonly avgCostUsd: number | null;
  readonly avgLatencyMs: number;
  readonly avgHitK: number;
  readonly avgRecallK: number;
  readonly avgQuality: number;
  readonly avgRemoteCalls: number;
  readonly avgJudgeInputTokens: number;
  readonly avgJudgeOutputTokens: number;
}

export function summarizeRuns(runs: readonly BenchRunRecord[]): VariantSummary[] {
  const order: BenchVariant[] = ["A", "B", "C"];
  const variants = order.filter((variant) => runs.some((run) => run.variant === variant));
  const summaries: VariantSummary[] = [];
  for (const variant of variants) {
    const list = runs.filter((run) => run.variant === variant);
    const ok = list.filter((run) => run.error === undefined);
    const denom = Math.max(1, ok.length);
    const avg = (selector: (run: BenchRunRecord) => number): number =>
      ok.reduce((sum, run) => sum + selector(run), 0) / denom;
    const costs = ok.map((run) => run.costUsd);
    const knownCosts = costs.filter((cost): cost is number => cost !== null);
    summaries.push({
      variant,
      engine: list[0]?.engine ?? "native",
      count: list.length,
      errors: list.length - ok.length,
      avgInputTokens: Math.round(avg((run) => run.inputTokens)),
      avgOutputTokens: Math.round(avg((run) => run.outputTokens)),
      avgCacheReadTokens: Math.round(avg((run) => run.cacheReadTokens)),
      avgCostUsd:
        knownCosts.length > 0
          ? Math.round(
              (knownCosts.reduce((sum, value) => sum + value, 0) / knownCosts.length) * 1_000_000,
            ) / 1_000_000
          : null,
      avgLatencyMs: Math.round(avg((run) => run.latencyMs)),
      avgHitK: Math.round(avg((run) => run.hitK) * 1000) / 1000,
      avgRecallK: Math.round(avg((run) => run.recallK) * 1000) / 1000,
      avgQuality: Math.round(avg((run) => run.quality) * 10) / 10,
      avgRemoteCalls: Math.round(avg((run) => run.remoteCalls) * 100) / 100,
      avgJudgeInputTokens: Math.round(avg((run) => run.judgeInputTokens ?? 0)),
      avgJudgeOutputTokens: Math.round(avg((run) => run.judgeOutputTokens ?? 0)),
    });
  }
  return summaries;
}
