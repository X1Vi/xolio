import { resolveModelName } from "../../ai/providers";
import { validateConfig } from "../../ai/settings";
import type { AiConfig } from "../../ai/types";
import { runAgents } from "../agents";
import { MekoError } from "../meko/client";
import { MekoEngine } from "../meko/engine";
import { NativeEngine } from "../native/engine";
import { resolveIndexes } from "../service";
import { listIndexSummaries, putBenchBatch, putBenchRun } from "../store";
import { totalsFromSteps } from "../trace";
import type {
  BenchBatch,
  BenchQuestion,
  BenchRunRecord,
  BenchVariant,
  ContextConfig,
  ContextEngine,
  EngineKind,
  MemoryItem,
} from "../types";
import { errorMessage, newId } from "../util";
import {
  gradeAnswerWithLlm,
  heuristicQuality,
  retrievalMetrics,
  type RetrievedRefSummary,
} from "./score";

export interface BenchRunnerOptions {
  readonly questions: readonly BenchQuestion[];
  readonly variants: readonly BenchVariant[];
  readonly runs: number;
  /** Shared-memory engine for variant B; variant C uses the other engine. A never shares. */
  readonly engineB: EngineKind;
  readonly aiConfig: AiConfig;
  readonly contextConfig: ContextConfig;
  readonly sourceIds?: readonly string[];
  readonly sourceId?: string;
  readonly judge: boolean;
  readonly cleanupMemories: boolean;
  readonly onProgress?: (progress: BenchProgress) => void;
  readonly signal?: AbortSignal;
}

export interface BenchProgress {
  readonly batchId: string;
  readonly completed: number;
  readonly total: number;
  readonly message: string;
  readonly record?: BenchRunRecord;
}

export interface BenchOutcome {
  readonly batch: BenchBatch;
  readonly runs: readonly BenchRunRecord[];
  readonly errors: readonly string[];
  readonly stopReason: string | null;
}

/** Which engine a benchmark variant uses (A has no shared memory but still retrieves locally). */
export function variantEngineKind(variant: BenchVariant, engineB: EngineKind): EngineKind {
  if (variant === "A") return "native";
  if (variant === "B") return engineB;
  return engineB === "meko" ? "native" : "meko";
}

function isAbortError(cause: unknown): boolean {
  return (
    (cause instanceof DOMException && cause.name === "AbortError") ||
    (cause instanceof Error && cause.name === "AbortError")
  );
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function engineForKind(
  kind: EngineKind,
  options: BenchRunnerOptions,
  benchProfileId: string,
): ContextEngine {
  if (kind === "meko") {
    return new MekoEngine({
      ...options.contextConfig,
      engine: "meko",
      profileId: benchProfileId,
    });
  }
  return new NativeEngine(resolveIndexes);
}

/**
 * Run the Theme 08 A/B(/C) benchmark and persist every run record.
 *
 * Shared memory accumulates across the runs of a batch: every variant gets its
 * own batch session id so B and C never contaminate each other, but all runs
 * (and questions) within one variant share one session — run 1 is cold and the
 * final run is warm. A variant keeps no shared memory.
 */
export async function runBenchmark(options: BenchRunnerOptions): Promise<BenchOutcome> {
  const configError = validateConfig(options.aiConfig);
  if (configError !== null) throw new Error(configError);
  if (options.questions.length === 0) throw new Error("Select at least one benchmark question.");
  if (!Number.isFinite(options.runs) || options.runs < 1) {
    throw new Error("Run count must be at least 1.");
  }
  const runs = Math.floor(options.runs);
  const variants = [...new Set(options.variants)];
  if (variants.length === 0) throw new Error("Select at least one variant.");
  const needsMeko = variants.some(
    (variant) => variantEngineKind(variant, options.engineB) === "meko",
  );
  if (
    needsMeko &&
    (options.contextConfig.mekoApiKey.trim() === "" ||
      options.contextConfig.mekoDatapackId.trim() === "")
  ) {
    throw new MekoError(
      "This variant set uses Meko shared memory, which needs a Meko API key and datapack ID in Lab Settings. You can switch the B engine to Native or deselect Meko variants.",
      { code: "NO_MEKO_CONFIG" },
    );
  }
  const total = options.questions.length * variants.length * runs;
  if (total > 5000) {
    throw new Error(
      `That plan is ${total.toLocaleString()} question-runs. Keep a batch under 5,000 runs and split it into smaller batches.`,
    );
  }
  const active = await listIndexSummaries();
  if (active.length === 0) {
    throw new Error("Index at least one source before running the benchmark.");
  }

  const batchId = newId("bench");
  const benchProfileId = `${options.contextConfig.profileId || "local"}-${batchId.slice(-8)}`;
  const batch: BenchBatch = {
    id: batchId,
    createdAt: Date.now(),
    variants,
    runs,
    questionIds: options.questions.map((question) => question.id),
    sourceIds:
      options.sourceIds !== undefined
        ? [...options.sourceIds]
        : active.map((summary) => summary.sourceId),
    provider: options.aiConfig.providerId,
    model: resolveModelName(options.aiConfig),
    engineB: options.engineB,
  };
  await putBenchBatch(batch);

  let completed = 0;
  const records: BenchRunRecord[] = [];
  const errors: string[] = [];
  const createdMemories: { item: MemoryItem; engineKind: EngineKind }[] = [];
  let consecutiveErrors = 0;
  let stopReason: string | null = null;

  const report = (message: string, record?: BenchRunRecord): void => {
    options.onProgress?.({
      batchId,
      completed,
      total,
      message,
      ...(record !== undefined ? { record } : {}),
    });
  };

  try {
    for (let runIndex = 1; runIndex <= runs && stopReason === null; runIndex += 1) {
      for (const question of options.questions) {
        if (stopReason !== null) break;
        // Alternate variant order per run to balance provider drift.
        const orderedVariants = runIndex % 2 === 1 ? variants : [...variants].reverse();
        for (const variant of orderedVariants) {
          if (options.signal?.aborted === true) {
            stopReason = "Stopped by user.";
            break;
          }
          if (consecutiveErrors >= 3) break;
          const useMemory = variant !== "A";
          const engineKind = variantEngineKind(variant, options.engineB);
          const engine = engineForKind(engineKind, options, benchProfileId);
          // One session per batch+variant: memories accumulate across runs.
          const sessionId = `bench:${batchId}:${variant}`;
          const startedAt = nowMs();
          report(`Run ${runIndex}/${runs} · ${question.id} · variant ${variant} (${engineKind})…`);
          try {
            const result = await runAgents({
              question: question.question,
              mode: "team",
              engine,
              aiConfig: options.aiConfig,
              ...(options.sourceIds !== undefined ? { sourceIds: options.sourceIds } : {}),
              ...(options.sourceId !== undefined ? { sourceId: options.sourceId } : {}),
              sessionId,
              useMemory,
              strictSession: true,
              ...(options.signal !== undefined ? { signal: options.signal } : {}),
            });
            if (result.memoriesWritten !== undefined) {
              for (const item of result.memoriesWritten) {
                createdMemories.push({ item, engineKind: engine.kind });
              }
            }
            const retrievedRefs: RetrievedRefSummary[] = result.passages.map((passage) => ({
              chapter: passage.ref.chapter,
              ...(passage.ref.section !== undefined ? { section: passage.ref.section } : {}),
              title: passage.ref.chapterTitle,
            }));
            const metrics = retrievalMetrics(question, retrievedRefs);
            let quality = heuristicQuality(question, result.answer);
            let judgeInputTokens: number | undefined;
            let judgeOutputTokens: number | undefined;
            let judgeCostUsd: number | null | undefined;
            let judgeLatencyMs: number | undefined;
            if (options.judge) {
              try {
                const judged = await gradeAnswerWithLlm({
                  question,
                  answerText: result.answer,
                  aiConfig: options.aiConfig,
                  ...(options.signal !== undefined ? { signal: options.signal } : {}),
                });
                quality = judged.score;
                judgeInputTokens = judged.inputTokens;
                judgeOutputTokens = judged.outputTokens;
                judgeCostUsd = judged.costUsd;
                judgeLatencyMs = judged.latencyMs;
              } catch (cause) {
                if (isAbortError(cause)) throw cause;
                errors.push(`Judge fallback for ${question.id}/${variant}: ${errorMessage(cause)}`);
              }
            }
            const totals = totalsFromSteps(result.steps);
            const record: BenchRunRecord = {
              id: newId("benchrun"),
              batchId,
              questionId: question.id,
              variant,
              run: runIndex,
              engine: engine.kind,
              provider: options.aiConfig.providerId,
              model: resolveModelName(options.aiConfig),
              question: question.question,
              inputTokens: totals.inputTokens,
              outputTokens: totals.outputTokens,
              cacheReadTokens: totals.cacheReadTokens,
              costUsd: totals.costUsd,
              latencyMs: totals.latencyMs > 0 ? totals.latencyMs : Math.round(nowMs() - startedAt),
              hitK: metrics.hitK,
              recallK: Math.round(metrics.recallK * 1000) / 1000,
              quality,
              answer: result.answer,
              ...(result.exam !== undefined ? { exam: result.exam } : {}),
              retrievedRefs,
              steps: result.steps,
              remoteCalls: totals.remoteCalls,
              ...(judgeInputTokens !== undefined ? { judgeInputTokens } : {}),
              ...(judgeOutputTokens !== undefined ? { judgeOutputTokens } : {}),
              ...(judgeCostUsd !== undefined ? { judgeCostUsd } : {}),
              ...(judgeLatencyMs !== undefined ? { judgeLatencyMs } : {}),
              createdAt: Date.now(),
            };
            await putBenchRun(record);
            records.push(record);
            completed += 1;
            consecutiveErrors = 0;
            report(
              `Done ${question.id} · ${variant} · ${record.inputTokens.toLocaleString()} in / ${record.outputTokens.toLocaleString()} out · quality ${record.quality}`,
              record,
            );
          } catch (cause) {
            if (isAbortError(cause)) {
              stopReason = "Stopped by user.";
              break;
            }
            const message = errorMessage(cause, "Run failed.");
            consecutiveErrors += 1;
            const failed: BenchRunRecord = {
              id: newId("benchrun"),
              batchId,
              questionId: question.id,
              variant,
              run: runIndex,
              engine: engine.kind,
              provider: options.aiConfig.providerId,
              model: resolveModelName(options.aiConfig),
              question: question.question,
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              costUsd: null,
              latencyMs: Math.round(nowMs() - startedAt),
              hitK: 0,
              recallK: 0,
              quality: 0,
              answer: "",
              retrievedRefs: [],
              steps: [],
              error: message,
              remoteCalls: 0,
              createdAt: Date.now(),
            };
            await putBenchRun(failed);
            records.push(failed);
            completed += 1;
            errors.push(`${question.id} / ${variant}: ${message}`);
            report(`Error on ${question.id} · ${variant}: ${message}`, failed);
            if (consecutiveErrors >= 3) {
              stopReason = `Stopped after 3 consecutive errors. Last error: ${message}`;
              break;
            }
          }
        }
      }
    }
  } finally {
    if (options.cleanupMemories && createdMemories.length > 0) {
      report(`Cleaning up ${createdMemories.length} benchmark memories…`);
      const cleanupEngineCache = new Map<EngineKind, ContextEngine>();
      for (const created of createdMemories) {
        try {
          let cleanupEngine = cleanupEngineCache.get(created.engineKind);
          if (cleanupEngine === undefined) {
            cleanupEngine =
              created.engineKind === "meko"
                ? new MekoEngine({
                    ...options.contextConfig,
                    engine: "meko",
                    profileId: benchProfileId,
                  })
                : new NativeEngine(resolveIndexes);
            cleanupEngineCache.set(created.engineKind, cleanupEngine);
          }
          await cleanupEngine.forget(created.item);
        } catch (cause) {
          errors.push(`Memory cleanup failed: ${errorMessage(cause)}`);
        }
      }
    }
  }

  return {
    batch,
    runs: records,
    errors,
    stopReason,
  };
}
