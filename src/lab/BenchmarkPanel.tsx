import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  FileJson,
  FileText,
  FlaskConical,
  Info,
  Play,
  Square,
  Table2,
} from "./icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runBenchmark, variantEngineKind } from "../context/bench/runner";
import {
  computeVariantStats,
  heuristicQuality,
  savingsPercent,
  statsByDifficulty,
} from "../context/bench/score";
import { THEME08_BOOK, THEME08_QUESTIONS, parseBenchQuestions } from "../context/bench/theme08";
import {
  estimateCostUsd,
  getModelPrice,
  savePriceOverride,
  PRICING_NOTE,
} from "../context/pricing";
import { listBenchBatches, listBenchRuns } from "../context/store";
import { formatTokens, formatUsd } from "../context/trace";
import type {
  BenchBatch,
  BenchQuestion,
  BenchRunRecord,
  BenchVariant,
  EngineKind,
} from "../context/types";
import { errorMessage } from "../context/util";
import { resolveModelName } from "../ai/providers";
import { validateConfig } from "../ai/settings";
import { downloadText, formatDate, formatMs, isAbortError, toCsv } from "./format";
import type { LabPanelProps } from "./panelTypes";

interface RunPlan {
  readonly questionIds: readonly string[];
  readonly variants: readonly BenchVariant[];
  readonly runs: number;
  readonly judge: boolean;
}

interface PlanProjection {
  readonly totalRuns: number;
  readonly agentCalls: number;
  readonly judgeCalls: number;
  readonly llmCalls: number;
  readonly estInputTokens: number;
  readonly estOutputTokens: number;
  readonly estCostUsd: number | null;
  readonly mekoSearches: number;
  readonly mekoWrites: number;
}

const ALL_VARIANTS: readonly BenchVariant[] = ["A", "B", "C"];
const DIFFICULTY_LABEL: Record<BenchQuestion["difficulty"], string> = {
  "single-chapter": "Single chapter",
  "cross-chapter": "Cross chapter",
  conceptual: "Conceptual",
};

/** Rough pre-run projection: 3 agent calls per question-run, optional 1 judge call. */
function projectPlan(plan: RunPlan, engineB: EngineKind, model: string): PlanProjection {
  const totalRuns = plan.questionIds.length * plan.variants.length * Math.max(1, plan.runs);
  const agentCalls = totalRuns * 3;
  const judgeCalls = plan.judge ? totalRuns : 0;
  const estInputTokens = agentCalls * 2000 + judgeCalls * 900;
  const estOutputTokens = agentCalls * 450 + judgeCalls * 250;
  const mekoRuns = plan.variants.filter(
    (variant) => variantEngineKind(variant, engineB) === "meko",
  ).length;
  const totalMekoRuns = plan.questionIds.length * mekoRuns * Math.max(1, plan.runs);
  return {
    totalRuns,
    agentCalls,
    judgeCalls,
    llmCalls: agentCalls + judgeCalls,
    estInputTokens,
    estOutputTokens,
    estCostUsd: estimateCostUsd(model, {
      inputTokens: estInputTokens,
      outputTokens: estOutputTokens,
    }),
    mekoSearches: totalMekoRuns * 2,
    mekoWrites: totalMekoRuns * 3,
  };
}

function engineLabel(kind: EngineKind): string {
  return kind === "meko" ? "Meko" : "Native";
}

function priceDraftFor(model: string): { input: string; cached: string; output: string } {
  const price = getModelPrice(model);
  if (price === undefined) return { input: "", cached: "", output: "" };
  return {
    input: String(price.inputPerM),
    cached: price.cachedInputPerM !== undefined ? String(price.cachedInputPerM) : "",
    output: String(price.outputPerM),
  };
}

function savingsText(value: number | null): string {
  if (value === null) return "n/a";
  if (value > 0) return `↓ ${value.toFixed(1)}% saved`;
  if (value < 0) return `↑ ${Math.abs(value).toFixed(1)}% more`;
  return "0%";
}

export function BenchmarkPanel(props: LabPanelProps) {
  const { ai, contextConfig, summaries, notify, goTab } = props;
  const [questions, setQuestions] = useState<BenchQuestion[]>(() => [...THEME08_QUESTIONS]);
  const [questionSetName, setQuestionSetName] = useState("Theme 08 built-in (20 questions)");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(THEME08_QUESTIONS.map((question) => question.id)),
  );
  const [expandedQuestion, setExpandedQuestion] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const mekoConfigured =
    contextConfig.mekoApiKey.trim() !== "" && contextConfig.mekoDatapackId.trim() !== "";
  const [engineB, setEngineB] = useState<EngineKind>(() => (mekoConfigured ? "meko" : "native"));
  const otherEngine: EngineKind = engineB === "meko" ? "native" : "meko";
  const [variants, setVariants] = useState<Set<BenchVariant>>(
    () => new Set<BenchVariant>(["A", "B"]),
  );
  const [runs, setRuns] = useState(1);
  const [judge, setJudge] = useState(false);
  const [cleanup, setCleanup] = useState(true);
  const [sourceChoice, setSourceChoice] = useState("");

  const [pendingPlan, setPendingPlan] = useState<RunPlan | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{
    readonly message: string;
    readonly completed: number;
    readonly total: number;
  } | null>(null);
  const [liveRuns, setLiveRuns] = useState<BenchRunRecord[]>([]);
  const [stopReason, setStopReason] = useState<string | null>(null);
  const [lastErrors, setLastErrors] = useState<string[]>([]);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [batches, setBatches] = useState<BenchBatch[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [batchRuns, setBatchRuns] = useState<BenchRunRecord[]>([]);
  const [loadedBatchId, setLoadedBatchId] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const runsLoading = batchId !== null && !running && loadedBatchId !== batchId;

  const [priceDraft, setPriceDraft] = useState(() =>
    priceDraftFor(resolveModelName(ai.config)),
  );

  const model = resolveModelName(ai.config);
  const aiIssue = validateConfig(ai.config);
  const sourceId = useMemo(() => {
    if (sourceChoice !== "" && summaries.some((summary) => summary.sourceId === sourceChoice)) {
      return sourceChoice;
    }
    const artOfWar = summaries.find(
      (summary) =>
        summary.sourceId === THEME08_BOOK.sourceId || /art of war/i.test(summary.title),
    );
    return (artOfWar ?? summaries[0])?.sourceId ?? "";
  }, [sourceChoice, summaries]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const refreshBatches = useCallback(
    async (selectId?: string): Promise<void> => {
      try {
        const list = await listBenchBatches();
        setBatches(list);
        setBatchId((current) => selectId ?? current ?? list[0]?.id ?? null);
      } catch (cause) {
        notify(errorMessage(cause, "Could not read saved benchmark batches."), "error");
      }
    },
    [notify],
  );

  useEffect(() => {
    let cancelled = false;
    listBenchBatches()
      .then((list) => {
        if (cancelled) return;
        setBatches(list);
        setBatchId((current) => current ?? list[0]?.id ?? null);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          notify(errorMessage(cause, "Could not read saved benchmark batches."), "error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);

  useEffect(() => {
    if (batchId === null || running) return;
    let cancelled = false;
    const target = batchId;
    listBenchRuns(target)
      .then((list) => {
        if (!cancelled) {
          setBatchRuns(
            list.sort((a, b) => a.run - b.run || a.questionId.localeCompare(b.questionId)),
          );
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) notify(errorMessage(cause, "Could not read benchmark runs."), "error");
      })
      .finally(() => {
        if (!cancelled) setLoadedBatchId(target);
      });
    return () => {
      cancelled = true;
    };
  }, [batchId, running, notify]);

  const selectedQuestions = useMemo(
    () => questions.filter((question) => selectedIds.has(question.id)),
    [questions, selectedIds],
  );
  const selectedVariants = useMemo(
    () => ALL_VARIANTS.filter((variant) => variants.has(variant)),
    [variants],
  );
  const questionMap = useMemo(
    () => new Map(questions.map((question) => [question.id, question])),
    [questions],
  );

  const currentPlan: RunPlan = useMemo(
    () => ({
      questionIds: selectedQuestions.map((question) => question.id),
      variants: selectedVariants,
      runs,
      judge,
    }),
    [judge, runs, selectedQuestions, selectedVariants],
  );
  const projection = useMemo(
    () => projectPlan(currentPlan, engineB, model),
    [currentPlan, engineB, model],
  );

  const planProblems = useCallback(
    (plan: RunPlan): string | null => {
      if (aiIssue !== null) return aiIssue;
      if (sourceId === "") return "Index a source first, then choose the book under test.";
      if (plan.questionIds.length === 0) return "Select at least one benchmark question.";
      if (plan.variants.length === 0) return "Select at least one variant.";
      if (!Number.isFinite(plan.runs) || plan.runs < 1)
        return "Runs per variant must be at least 1.";
      const needsMeko = plan.variants.some(
        (variant) => variantEngineKind(variant, engineB) === "meko",
      );
      if (needsMeko && !mekoConfigured) {
        return "A selected variant uses Meko shared memory, which needs a Meko API key and datapack ID in Settings.";
      }
      return null;
    },
    [aiIssue, engineB, mekoConfigured, sourceId],
  );

  const startPlan = useCallback(
    async (plan: RunPlan): Promise<void> => {
      const problem = planProblems(plan);
      if (problem !== null) {
        notify(problem, "error");
        setPendingPlan(null);
        return;
      }
      const chosenQuestions = questions.filter((question) =>
        plan.questionIds.includes(question.id),
      );
      const controller = new AbortController();
      abortRef.current = controller;
      setRunning(true);
      setPendingPlan(null);
      setStopReason(null);
      setLastErrors([]);
      setFatalError(null);
      setSelectedRunId(null);
      setLiveRuns([]);
      setBatchRuns([]);
      const total = chosenQuestions.length * plan.variants.length * Math.max(1, plan.runs);
      setProgress({ message: "Starting benchmark…", completed: 0, total });
      try {
        const outcome = await runBenchmark({
          questions: chosenQuestions,
          variants: plan.variants,
          runs: plan.runs,
          engineB,
          aiConfig: ai.config,
          contextConfig,
          sourceIds: [sourceId],
          sourceId,
          judge: plan.judge,
          cleanupMemories: cleanup,
          onProgress: (update) => {
            setProgress({
              message: update.message,
              completed: update.completed,
              total: update.total,
            });
            if (update.record !== undefined) {
              const record = update.record;
              setLiveRuns((previous) => [...previous, record]);
            }
          },
          signal: controller.signal,
        });
        setStopReason(outcome.stopReason);
        setLastErrors([...outcome.errors]);
        notify(
          `Benchmark finished: ${outcome.runs.length} run${outcome.runs.length === 1 ? "" : "s"}${
            outcome.errors.length > 0 ? `, ${outcome.errors.length} note/error(s)` : ""
          }.`,
          outcome.errors.length > 0 ? "info" : "success",
        );
        await refreshBatches(outcome.batch.id);
      } catch (cause) {
        if (isAbortError(cause)) {
          setStopReason("Stopped by user.");
        } else {
          const message = errorMessage(cause, "The benchmark could not start.");
          setFatalError(message);
          notify(message, "error");
          await refreshBatches();
        }
      } finally {
        setRunning(false);
        setProgress(null);
        abortRef.current = null;
      }
    },
    [
      ai.config,
      cleanup,
      contextConfig,
      engineB,
      notify,
      planProblems,
      questions,
      refreshBatches,
      sourceId,
    ],
  );

  const toggleQuestion = (id: string, on: boolean): void => {
    setPendingPlan(null);
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleVariant = (variant: BenchVariant, on: boolean): void => {
    setPendingPlan(null);
    setVariants((previous) => {
      const next = new Set(previous);
      if (on) next.add(variant);
      else next.delete(variant);
      return next;
    });
  };

  const loadCustomQuestions = async (file: File): Promise<void> => {
    try {
      const text = await file.text();
      const parsed = parseBenchQuestions(text);
      if (parsed.length === 0) {
        notify(
          "No questions found. Use headings like “## Q01”, “**Question:**”, “**Sources:**”, and “**Key points:**”.",
          "error",
        );
        return;
      }
      setPendingPlan(null);
      setQuestions(parsed);
      setSelectedIds(new Set(parsed.map((question) => question.id)));
      setQuestionSetName(`${file.name} (${parsed.length} questions)`);
      notify(`Loaded ${parsed.length} questions from ${file.name}.`, "success");
    } catch (cause) {
      notify(errorMessage(cause, "Could not read the question file."), "error");
    }
  };

  const resetTheme08 = (): void => {
    setPendingPlan(null);
    setQuestions([...THEME08_QUESTIONS]);
    setSelectedIds(new Set(THEME08_QUESTIONS.map((question) => question.id)));
    setQuestionSetName("Theme 08 built-in (20 questions)");
    setExpandedQuestion(null);
  };

  const savePrice = (): void => {
    const inputPerM = Number(priceDraft.input);
    const outputPerM = Number(priceDraft.output);
    const cachedText = priceDraft.cached.trim();
    const cachedPerM = cachedText === "" ? undefined : Number(cachedText);
    if (
      !Number.isFinite(inputPerM) ||
      !Number.isFinite(outputPerM) ||
      inputPerM < 0 ||
      outputPerM < 0 ||
      (cachedPerM !== undefined && (!Number.isFinite(cachedPerM) || cachedPerM < 0))
    ) {
      notify("Enter non-negative numbers for the price fields.", "error");
      return;
    }
    savePriceOverride(model, {
      inputPerM,
      outputPerM,
      ...(cachedPerM !== undefined ? { cachedInputPerM: cachedPerM } : {}),
    });
    setPriceDraft(priceDraftFor(model));
    notify(`Saved price override for ${model}.`, "success");
  };

  const resetPrice = (): void => {
    savePriceOverride(model, null);
    setPriceDraft(priceDraftFor(model));
    notify(`Reset ${model} to the built-in price estimate.`, "info");
  };

  const displayRuns = running ? liveRuns : batchRuns;
  const stats = useMemo(() => computeVariantStats(displayRuns), [displayRuns]);
  const difficultyStats = useMemo(
    () => statsByDifficulty(displayRuns, questions.length > 0 ? questions : [...THEME08_QUESTIONS]),
    [displayRuns, questions],
  );
  const statA = stats.find((entry) => entry.variant === "A");
  const statB = stats.find((entry) => entry.variant === "B");
  const statC = stats.find((entry) => entry.variant === "C");
  const inputSavingsB =
    statA !== undefined && statB !== undefined
      ? savingsPercent(statA.meanInputTokens, statB.meanInputTokens)
      : null;
  const costSavingsB =
    statA !== undefined &&
    statB !== undefined &&
    statA.meanCostUsd !== null &&
    statB.meanCostUsd !== null
      ? savingsPercent(statA.meanCostUsd, statB.meanCostUsd)
      : null;
  const inputSavingsC =
    statA !== undefined && statC !== undefined
      ? savingsPercent(statA.meanInputTokens, statC.meanInputTokens)
      : null;

  const selectedBatch =
    batchId !== null ? (batches.find((batch) => batch.id === batchId) ?? null) : null;
  const selectedRun = displayRuns.find((run) => run.id === selectedRunId) ?? null;
  const selectedRunQuestion =
    selectedRun !== null
      ? (questionMap.get(selectedRun.questionId) ??
        THEME08_QUESTIONS.find((question) => question.id === selectedRun.questionId))
      : undefined;

  const exportBase = `xolio-benchmark-${batchId ?? "live"}`;
  const exportJson = (): void => {
    const payload = {
      exportedAt: new Date().toISOString(),
      book: THEME08_BOOK,
      batch: selectedBatch,
      engineB,
      stats,
      runs: displayRuns,
    };
    downloadText(`${exportBase}.json`, JSON.stringify(payload, null, 2), "application/json");
    notify("Exported benchmark JSON (includes full audit traces).", "success");
  };
  const exportCsv = (): void => {
    const header = [
      "batchId",
      "variant",
      "engine",
      "run",
      "questionId",
      "difficulty",
      "provider",
      "model",
      "inputTokens",
      "outputTokens",
      "cacheReadTokens",
      "costUsd",
      "latencyMs",
      "hitK",
      "recallK",
      "quality",
      "remoteCalls",
      "judgeInputTokens",
      "judgeOutputTokens",
      "error",
    ];
    const rows = displayRuns.map((run) => [
      run.batchId,
      run.variant,
      run.engine,
      run.run,
      run.questionId,
      questionMap.get(run.questionId)?.difficulty ??
        THEME08_QUESTIONS.find((question) => question.id === run.questionId)?.difficulty ??
        "",
      run.provider,
      run.model,
      run.inputTokens,
      run.outputTokens,
      run.cacheReadTokens,
      run.costUsd ?? "",
      run.latencyMs,
      run.hitK,
      run.recallK,
      run.quality,
      run.remoteCalls,
      run.judgeInputTokens ?? "",
      run.judgeOutputTokens ?? "",
      run.error ?? "",
    ]);
    downloadText(`${exportBase}.csv`, toCsv([header, ...rows]), "text/csv;charset=utf-8");
    notify("Exported benchmark CSV (one row per run).", "success");
  };

  const maxInput = Math.max(1, ...stats.map((entry) => entry.meanInputTokens));
  const maxLatency = Math.max(1, ...stats.map((entry) => entry.meanLatencyMs));

  return (
    <div className="lab-panel">
      <section className="lab-card">
        <div className="lab-card-head">
          <div>
            <h2>
              <FlaskConical size={18} /> Theme 08 · Token-efficiency benchmark
            </h2>
            <p className="lab-muted">
              Compares baseline agents without shared memory (A) against agents using shared memory
              (B, plus optional C). Same provider, model, questions, and <code>temperature 0</code>{" "}
              for every variant. All agents&apos; tokens, estimated cost, latency, retrieval
              accuracy, and answer quality are recorded per run with a full audit trace.
            </p>
          </div>
        </div>
        <div className="lab-note-row">
          <span className="lab-chip">
            Book: {THEME08_BOOK.title} — {THEME08_BOOK.author}
          </span>
          <span className="lab-chip">{THEME08_BOOK.source}</span>
          <span className="lab-chip">Discover entry: {THEME08_BOOK.entryId}</span>
        </div>
        <div className="lab-note-row">
          <span className="lab-chip">{questions.length} questions in set</span>
          <span className="lab-chip">{questionSetName}</span>
          <input
            ref={fileInput}
            type="file"
            accept=".md,.markdown,text/markdown"
            className="lab-visually-hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file !== undefined) void loadCustomQuestions(file);
            }}
          />
          <button type="button" className="lab-btn" onClick={() => fileInput.current?.click()}>
            <FileText size={15} /> Load custom question set (.md)
          </button>
          {questionSetName !== "Theme 08 built-in (20 questions)" && (
            <button type="button" className="lab-btn" onClick={resetTheme08}>
              Reset to Theme 08
            </button>
          )}
        </div>
        <p className="lab-muted lab-small">
          The 20-question set uses <em>The Art of War</em> (Project Gutenberg #132): 8
          single-chapter, 8 cross-chapter, and 4 conceptual questions. Add it from Discover → Free
          classics, then index it in Sources. Custom question files use the same Markdown format as
          the built-in set; difficulty labels and expected sources drive retrieval scoring.
        </p>
      </section>

      <section className="lab-card">
        <div className="lab-card-head">
          <h3>Questions ({selectedQuestions.length} selected)</h3>
          <div className="lab-row">
            <button
              type="button"
              className="lab-btn lab-btn-small"
              onClick={() => {
                setPendingPlan(null);
                setSelectedIds(new Set(questions.map((question) => question.id)));
              }}
            >
              Select all
            </button>
            <button
              type="button"
              className="lab-btn lab-btn-small"
              onClick={() => {
                setPendingPlan(null);
                setSelectedIds(new Set());
              }}
            >
              Clear
            </button>
          </div>
        </div>
        <div className="lab-question-list">
          {questions.map((question) => {
            const checked = selectedIds.has(question.id);
            const open = expandedQuestion === question.id;
            return (
              <div key={question.id} className={`lab-question ${checked ? "is-selected" : ""}`}>
                <div className="lab-question-row">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) => {
                      toggleQuestion(question.id, event.target.checked);
                    }}
                    aria-label={`Select ${question.id}`}
                  />
                  <span className="lab-qid">{question.id.toUpperCase()}</span>
                  <span className={`lab-badge lab-badge-diff-${question.difficulty}`}>
                    {DIFFICULTY_LABEL[question.difficulty]}
                  </span>
                  <button
                    type="button"
                    className="lab-question-text"
                    onClick={() => {
                      setExpandedQuestion(open ? null : question.id);
                    }}
                    aria-expanded={open}
                  >
                    {question.question}
                  </button>
                </div>
                {open && (
                  <div className="lab-question-detail">
                    <div className="lab-small">
                      <strong>Expected sources:</strong>{" "}
                      {question.expectedSources
                        .map(
                          (source) =>
                            `Ch. ${source.chapter}${source.title !== undefined ? ` (${source.title})` : ""}`,
                        )
                        .join("; ") || "—"}
                    </div>
                    <div className="lab-small">
                      <strong>Key points:</strong>
                    </div>
                    <ul className="lab-small lab-keypoints">
                      {question.expectedPoints.map((point, index) => (
                        <li key={`${question.id}:${index}`}>{point}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="lab-card">
        <h3>
          <Play size={17} /> Run plan
        </h3>
        {aiIssue !== null && (
          <div className="lab-alert lab-alert-warn">
            <AlertTriangle size={15} /> {aiIssue}{" "}
            <button
              type="button"
              className="lab-link-btn"
              onClick={() => {
                goTab("settings");
              }}
            >
              Open Settings
            </button>
          </div>
        )}
        {summaries.length === 0 && (
          <div className="lab-alert lab-alert-warn">
            <AlertTriangle size={15} /> No indexed sources.{" "}
            <button
              type="button"
              className="lab-link-btn"
              onClick={() => {
                goTab("sources");
              }}
            >
              Index a book in Sources
            </button>{" "}
            before running the benchmark.
          </div>
        )}
        <div className="lab-form-grid">
          <label className="lab-field">
            <span className="lab-field-label">Book / source under test</span>
            <select
              value={sourceId}
              disabled={running}
              onChange={(event) => {
                setSourceChoice(event.target.value);
                setPendingPlan(null);
              }}
            >
              <option value="">Choose an indexed source…</option>
              {summaries.map((summary) => (
                <option key={summary.sourceId} value={summary.sourceId}>
                  {summary.title} ({summary.chapterCount} chapters)
                </option>
              ))}
            </select>
            <span className="lab-field-hint">Retrieval is restricted to this source.</span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Variant B shared-memory engine</span>
            <select
              value={engineB}
              disabled={running}
              onChange={(event) => {
                setEngineB(event.target.value as EngineKind);
                setPendingPlan(null);
              }}
            >
              <option value="native">Native · local shared memory</option>
              <option value="meko">Meko · cloud shared memory</option>
            </select>
            <span className="lab-field-hint">
              Variant C uses the other engine: {engineLabel(otherEngine)}.
              {!mekoConfigured ? " Meko key/datapack not configured yet." : ""}
            </span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Runs per variant</span>
            <div className="lab-inline-control">
              <input
                type="number"
                min={1}
                max={100}
                value={runs}
                disabled={running}
                onChange={(event) => {
                  setRuns(Math.max(1, Math.min(100, Math.floor(Number(event.target.value) || 1))));
                  setPendingPlan(null);
                }}
              />
              {[1, 2, 3, 10].map((count) => (
                <button
                  key={count}
                  type="button"
                  className={`lab-btn lab-btn-small ${runs === count ? "lab-btn-active" : ""}`}
                  disabled={running}
                  onClick={() => {
                    setRuns(count);
                    setPendingPlan(null);
                  }}
                >
                  {count}
                </button>
              ))}
            </div>
            <span className="lab-field-hint">
              Full protocol = 10 runs. Smoke first with 1 run; memories accumulate across runs
              within a batch.
            </span>
          </label>
        </div>

        <div className="lab-variant-grid">
          {ALL_VARIANTS.map((variant) => {
            const kind = variantEngineKind(variant, engineB);
            const title =
              variant === "A"
                ? "A — Baseline · no shared memory"
                : variant === "B"
                  ? `B — Shared memory · ${engineLabel(kind)}`
                  : `C — Extra arm · Shared memory · ${engineLabel(kind)} (optional)`;
            const description =
              variant === "A"
                ? "Researcher, Tutor, and Examiner each retrieve passages independently and never read or write shared memory."
                : "Researcher retrieves once, writes an evidence pack to shared memory; Tutor answers from recalled findings; Examiner reviews using shared findings. Memory persists across runs in the batch.";
            return (
              <label
                key={variant}
                className={`lab-variant-card ${variants.has(variant) ? "is-selected" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={variants.has(variant)}
                  disabled={running}
                  onChange={(event) => {
                    toggleVariant(variant, event.target.checked);
                  }}
                />
                <span>
                  <strong>{title}</strong>
                  <span className="lab-muted lab-small">{description}</span>
                </span>
              </label>
            );
          })}
        </div>

        <div className="lab-row lab-row-wrap">
          <label className="lab-check-inline">
            <input
              type="checkbox"
              checked={judge}
              disabled={running}
              onChange={(event) => {
                setJudge(event.target.checked);
                setPendingPlan(null);
              }}
            />
            <span>
              <strong>Grade answers with LLM judge</strong>{" "}
              <span className="lab-muted lab-small">
                — extra call per run; judge tokens tracked separately, not counted in agent totals.
              </span>
            </span>
          </label>
          <label className="lab-check-inline">
            <input
              type="checkbox"
              checked={cleanup}
              disabled={running}
              onChange={(event) => {
                setCleanup(event.target.checked);
              }}
            />
            <span>
              <strong>Delete batch memories afterwards</strong>{" "}
              <span className="lab-muted lab-small">
                — cleans up memories written by this batch (Meko mirrors too).
              </span>
            </span>
          </label>
        </div>

        <div className="lab-projection">
          <h4>Projection before running</h4>
          <div className="lab-stat-grid">
            <div className="lab-stat">
              <span>Question-runs</span>
              <strong>{projection.totalRuns.toLocaleString()}</strong>
            </div>
            <div className="lab-stat">
              <span>LLM calls (≈)</span>
              <strong>{projection.llmCalls.toLocaleString()}</strong>
            </div>
            <div className="lab-stat">
              <span>Input tokens (≈)</span>
              <strong>{formatTokens(projection.estInputTokens)}</strong>
            </div>
            <div className="lab-stat">
              <span>Output tokens (≈)</span>
              <strong>{formatTokens(projection.estOutputTokens)}</strong>
            </div>
            <div className="lab-stat">
              <span>Est. API cost</span>
              <strong>{formatUsd(projection.estCostUsd)}</strong>
            </div>
            <div className="lab-stat">
              <span>Model</span>
              <strong className="lab-stat-small">{model}</strong>
            </div>
          </div>
          <p className="lab-muted lab-small">
            3 agent calls per question-run (Researcher, Tutor, Examiner) + 1 judge call when
            enabled. Token and cost numbers are rough estimates based on ~2,000 input / ~450 output
            tokens per agent call; actual usage is measured from the provider response.{" "}
            {PRICING_NOTE}
          </p>
          <p className="lab-muted lab-small">
            Meko usage for selected variants: ≈ {projection.mekoSearches} context/memory searches
            and ≈ {projection.mekoWrites} memory writes (Free plan allows 1,000 lifetime searches;
            memories accumulate over runs).
          </p>
        </div>

        <div className="lab-row lab-row-wrap lab-actions-row">
          <button
            type="button"
            className="lab-btn lab-btn-primary lab-btn-big"
            disabled={running}
            onClick={() => {
              const problem = planProblems(currentPlan);
              if (problem !== null) {
                notify(problem, "error");
                return;
              }
              setPendingPlan(currentPlan);
            }}
          >
            <Play size={16} /> Run benchmark…
          </button>
          <button
            type="button"
            className="lab-btn"
            disabled={running || questions.length === 0}
            onClick={() => {
              const first = selectedQuestions[0] ?? questions[0];
              if (first === undefined) return;
              const smokeVariants =
                selectedVariants.length > 0 ? selectedVariants : (["A", "B"] as const);
              setPendingPlan({
                questionIds: [first.id],
                variants: smokeVariants,
                runs: 1,
                judge: false,
              });
            }}
          >
            <FlaskConical size={15} /> Smoke run (1 question ×{" "}
            {Math.max(1, selectedVariants.length || 2)} variants × 1 run)
          </button>
          {running && (
            <button
              type="button"
              className="lab-btn lab-btn-danger"
              onClick={() => abortRef.current?.abort()}
            >
              <Square size={14} /> Stop
            </button>
          )}
        </div>

        {running && progress !== null && (
          <div className="lab-progress-box">
            <div className="lab-progress-head">
              <span>{progress.message}</span>
              <span>
                {progress.completed} / {progress.total}
              </span>
            </div>
            <div className="lab-progress-track">
              <div
                className="lab-progress-fill"
                style={{
                  width: `${
                    progress.total > 0
                      ? Math.round(Math.min(1, progress.completed / progress.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {pendingPlan !== null && (
          <div className="lab-confirm-card">
            {(() => {
              const p = projectPlan(pendingPlan, engineB, model);
              const problem = planProblems(pendingPlan);
              return (
                <>
                  <h4>
                    <AlertTriangle size={16} /> Confirm benchmark run
                  </h4>
                  {problem !== null ? (
                    <div className="lab-alert lab-alert-error">{problem}</div>
                  ) : (
                    <>
                      <p>
                        <strong>{pendingPlan.questionIds.length}</strong> question
                        {pendingPlan.questionIds.length === 1 ? "" : "s"} ×{" "}
                        <strong>{pendingPlan.variants.join(" + ")}</strong> variant
                        {pendingPlan.variants.length === 1 ? "" : "s"} ×{" "}
                        <strong>{pendingPlan.runs}</strong> run
                        {pendingPlan.runs === 1 ? "" : "s"} ={" "}
                        <strong>{p.totalRuns.toLocaleString()} question-runs</strong>, about{" "}
                        <strong>{p.llmCalls.toLocaleString()} LLM calls</strong> (~
                        {formatTokens(p.estInputTokens)} input / ~{formatTokens(p.estOutputTokens)}{" "}
                        output tokens, {formatUsd(p.estCostUsd)} estimated) using{" "}
                        <code>{model}</code>.
                        {pendingPlan.judge ? " Includes 1 LLM-judge call per run." : ""}
                        {p.mekoSearches > 0
                          ? ` Uses ≈ ${p.mekoSearches} Meko searches and ≈ ${p.mekoWrites} memory writes.`
                          : ""}
                      </p>
                      {p.llmCalls > 60 && (
                        <p className="lab-small lab-muted">
                          Large run: double-check the estimate and your provider budget before
                          confirming.
                        </p>
                      )}
                      <div className="lab-row lab-row-wrap">
                        <button
                          type="button"
                          className="lab-btn lab-btn-primary"
                          disabled={running}
                          onClick={() => void startPlan(pendingPlan)}
                        >
                          <CheckCircle2 size={15} /> Confirm and start (
                          {p.llmCalls.toLocaleString()} calls)
                        </button>
                        <button
                          type="button"
                          className="lab-btn"
                          disabled={running}
                          onClick={() => {
                            setPendingPlan(null);
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </section>

      <section className="lab-card">
        <h3>
          <BarChart3 size={17} /> Price estimate for {model}
        </h3>
        <div className="lab-form-grid lab-form-grid-3">
          <label className="lab-field">
            <span className="lab-field-label">Input $ / 1M tokens</span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={priceDraft.input}
              placeholder="e.g. 0.28"
              onChange={(event) => {
                setPriceDraft((d) => ({ ...d, input: event.target.value }));
              }}
            />
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Cached input $ / 1M tokens</span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={priceDraft.cached}
              placeholder="optional"
              onChange={(event) => {
                setPriceDraft((d) => ({ ...d, cached: event.target.value }));
              }}
            />
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Output $ / 1M tokens</span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={priceDraft.output}
              placeholder="e.g. 0.42"
              onChange={(event) => {
                setPriceDraft((d) => ({ ...d, output: event.target.value }));
              }}
            />
          </label>
        </div>
        <div className="lab-row lab-row-wrap">
          <button type="button" className="lab-btn lab-btn-primary" onClick={savePrice}>
            Save price override
          </button>
          <button type="button" className="lab-btn" onClick={resetPrice}>
            Reset to built-in table
          </button>
          <span className="lab-muted lab-small">{PRICING_NOTE}</span>
        </div>
      </section>

      {(batches.length > 0 || running || fatalError !== null) && (
        <section className="lab-card">
          <div className="lab-card-head">
            <h3>
              <Table2 size={17} /> Results
            </h3>
            <div className="lab-row lab-row-wrap">
              <select
                value={batchId ?? ""}
                disabled={running || batches.length === 0}
                onChange={(event) => {
                  setBatchId(event.target.value === "" ? null : event.target.value);
                  setBatchRuns([]);
                  setSelectedRunId(null);
                }}
                aria-label="Benchmark batch"
              >
                {batches.length === 0 && <option value="">Live batch</option>}
                {batches.map((batch) => (
                  <option key={batch.id} value={batch.id}>
                    {formatDate(batch.createdAt)} · {batch.model} · {batch.variants.join("+")} ·{" "}
                    {batch.runs} run{batch.runs === 1 ? "" : "s"} · {batch.questionIds.length} Q
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="lab-btn"
                disabled={displayRuns.length === 0}
                onClick={exportJson}
              >
                <FileJson size={15} /> Export JSON
              </button>
              <button
                type="button"
                className="lab-btn"
                disabled={displayRuns.length === 0}
                onClick={exportCsv}
              >
                <Download size={15} /> Export CSV
              </button>
            </div>
          </div>

          {fatalError !== null && (
            <div className="lab-alert lab-alert-error">
              <AlertTriangle size={15} /> {fatalError}
            </div>
          )}
          {stopReason !== null && (
            <div className="lab-alert lab-alert-warn">
              <Info size={15} /> {stopReason}
            </div>
          )}
          {lastErrors.length > 0 && (
            <details className="lab-details" open>
              <summary>
                {lastErrors.length} note{lastErrors.length === 1 ? "" : "s"} / error
                {lastErrors.length === 1 ? "" : "s"}
              </summary>
              <pre className="lab-pre lab-pre-small">{lastErrors.join("\n")}</pre>
            </details>
          )}
          {selectedBatch !== null && (
            <p className="lab-muted lab-small">
              Batch <code>{selectedBatch.id}</code> · {selectedBatch.provider} /{" "}
              {selectedBatch.model} · engine B {engineLabel(selectedBatch.engineB)} ·{" "}
              {selectedBatch.sourceIds.length} source
              {selectedBatch.sourceIds.length === 1 ? "" : "s"} · started{" "}
              {formatDate(selectedBatch.createdAt)}
              {running ? " · updating live…" : ""}
            </p>
          )}
          {running && liveRuns.length === 0 && progress !== null && (
            <p className="lab-muted">Waiting for the first completed run…</p>
          )}
          {runsLoading && <p className="lab-muted">Loading saved runs…</p>}
          {!running && displayRuns.length === 0 && !runsLoading && batches.length > 0 && (
            <p className="lab-muted">No runs stored for this batch yet.</p>
          )}

          {stats.length > 0 && (
            <>
              <div className="lab-stat-grid">
                <div className="lab-stat lab-stat-highlight">
                  <span>Input tokens · B vs A</span>
                  <strong>{savingsText(inputSavingsB)}</strong>
                  {statA !== undefined && statB !== undefined && (
                    <span className="lab-small lab-muted">
                      {formatTokens(statA.meanInputTokens)} → {formatTokens(statB.meanInputTokens)}
                    </span>
                  )}
                </div>
                <div className="lab-stat lab-stat-highlight">
                  <span>Est. cost · B vs A</span>
                  <strong>{savingsText(costSavingsB)}</strong>
                  {statA !== undefined && statB !== undefined && (
                    <span className="lab-small lab-muted">
                      {formatUsd(statA.meanCostUsd)} → {formatUsd(statB.meanCostUsd)}
                    </span>
                  )}
                </div>
                {statC !== undefined && (
                  <div className="lab-stat lab-stat-highlight">
                    <span>Input tokens · C vs A</span>
                    <strong>{savingsText(inputSavingsC)}</strong>
                  </div>
                )}
                <div className="lab-stat">
                  <span>Runs recorded</span>
                  <strong>{displayRuns.length.toLocaleString()}</strong>
                </div>
              </div>

              <div className="lab-chart-grid">
                <div className="lab-chart-card">
                  <h4>Mean input tokens per question-run</h4>
                  {stats.map((entry) => (
                    <div key={entry.variant} className="lab-bar-row">
                      <span className="lab-bar-label">
                        {entry.variant} · {engineLabel(entry.engine)}
                      </span>
                      <div className="lab-bar-track">
                        <div
                          className={`lab-bar-fill lab-bar-${entry.variant}`}
                          style={{
                            width: `${Math.max(2, Math.round((entry.meanInputTokens / maxInput) * 100))}%`,
                          }}
                        />
                      </div>
                      <span className="lab-bar-value">{formatTokens(entry.meanInputTokens)}</span>
                    </div>
                  ))}
                </div>
                <div className="lab-chart-card">
                  <h4>Mean latency &amp; quality</h4>
                  {stats.map((entry) => (
                    <div key={entry.variant} className="lab-chart-mini">
                      <div className="lab-bar-row">
                        <span className="lab-bar-label">Latency {entry.variant}</span>
                        <div className="lab-bar-track">
                          <div
                            className="lab-bar-fill lab-bar-latency"
                            style={{
                              width: `${Math.max(2, Math.round((entry.meanLatencyMs / maxLatency) * 100))}%`,
                            }}
                          />
                        </div>
                        <span className="lab-bar-value">{formatMs(entry.meanLatencyMs)}</span>
                      </div>
                      <div className="lab-bar-row">
                        <span className="lab-bar-label">Quality {entry.variant}</span>
                        <div className="lab-bar-track">
                          <div
                            className="lab-bar-fill lab-bar-quality"
                            style={{ width: `${Math.max(2, Math.round(entry.quality))}%` }}
                          />
                        </div>
                        <span className="lab-bar-value">{entry.quality.toFixed(1)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <h4 className="lab-subhead">Variant summary</h4>
              <div className="lab-trace-wrap">
                <table className="lab-table">
                  <thead>
                    <tr>
                      <th>Variant</th>
                      <th>Engine</th>
                      <th>Runs (err)</th>
                      <th>Input mean / med / p95</th>
                      <th>Output mean</th>
                      <th>Cache read</th>
                      <th>Cost mean</th>
                      <th>Latency mean / p50 / p95</th>
                      <th>Hit@k</th>
                      <th>Recall@k</th>
                      <th>Quality</th>
                      <th>Engine calls</th>
                      <th>Judge in/out</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.map((entry) => (
                      <tr key={entry.variant}>
                        <td>
                          <strong>{entry.variant}</strong>
                        </td>
                        <td>{engineLabel(entry.engine)}</td>
                        <td>
                          {entry.count}
                          {entry.errors > 0 ? ` (${entry.errors})` : ""}
                        </td>
                        <td className="lab-nowrap">
                          {formatTokens(entry.meanInputTokens)} /{" "}
                          {formatTokens(entry.medianInputTokens)} /{" "}
                          {formatTokens(entry.p95InputTokens)}
                        </td>
                        <td>{formatTokens(entry.meanOutputTokens)}</td>
                        <td>{formatTokens(entry.meanCacheReadTokens)}</td>
                        <td>{formatUsd(entry.meanCostUsd)}</td>
                        <td className="lab-nowrap">
                          {formatMs(entry.meanLatencyMs)} / {formatMs(entry.p50LatencyMs)} /{" "}
                          {formatMs(entry.p95LatencyMs)}
                        </td>
                        <td>{entry.hitK.toFixed(3)}</td>
                        <td>{entry.recallK.toFixed(3)}</td>
                        <td>{entry.quality.toFixed(1)}</td>
                        <td>{entry.meanRemoteCalls}</td>
                        <td className="lab-nowrap">
                          {entry.meanJudgeInputTokens > 0 || entry.meanJudgeOutputTokens > 0
                            ? `${formatTokens(entry.meanJudgeInputTokens)} / ${formatTokens(entry.meanJudgeOutputTokens)}`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h4 className="lab-subhead">By difficulty</h4>
              <div className="lab-trace-wrap">
                <table className="lab-table">
                  <thead>
                    <tr>
                      <th>Variant</th>
                      <th>Difficulty</th>
                      <th>Runs</th>
                      <th>Mean input tokens</th>
                      <th>Hit@k</th>
                      <th>Recall@k</th>
                      <th>Quality</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ALL_VARIANTS.flatMap((variant) =>
                      difficultyStats[variant].map((row) => (
                        <tr key={`${variant}:${row.difficulty}`}>
                          <td>
                            <strong>{variant}</strong>
                          </td>
                          <td>{DIFFICULTY_LABEL[row.difficulty]}</td>
                          <td>{row.count}</td>
                          <td>{formatTokens(row.meanInputTokens)}</td>
                          <td>{row.hitK.toFixed(3)}</td>
                          <td>{row.recallK.toFixed(3)}</td>
                          <td>{row.meanQuality.toFixed(1)}</td>
                        </tr>
                      )),
                    )}
                  </tbody>
                </table>
              </div>

              <h4 className="lab-subhead">Run records ({displayRuns.length})</h4>
              <div className="lab-trace-wrap">
                <table className="lab-table">
                  <thead>
                    <tr>
                      <th>Run</th>
                      <th>Question</th>
                      <th>Variant</th>
                      <th>Engine</th>
                      <th>Input</th>
                      <th>Output</th>
                      <th>Cache</th>
                      <th>Cost</th>
                      <th>Latency</th>
                      <th>Hit@k</th>
                      <th>Recall@k</th>
                      <th>Quality</th>
                      <th>Engine calls</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {displayRuns.map((run) => (
                      <tr
                        key={run.id}
                        className={selectedRunId === run.id ? "is-selected-row" : ""}
                      >
                        <td>{run.run}</td>
                        <td>{run.questionId.toUpperCase()}</td>
                        <td>
                          <strong>{run.variant}</strong>
                        </td>
                        <td>{engineLabel(run.engine)}</td>
                        <td>{formatTokens(run.inputTokens)}</td>
                        <td>{formatTokens(run.outputTokens)}</td>
                        <td>{formatTokens(run.cacheReadTokens)}</td>
                        <td>{formatUsd(run.costUsd)}</td>
                        <td>{formatMs(run.latencyMs)}</td>
                        <td>{run.hitK.toFixed(2)}</td>
                        <td>{run.recallK.toFixed(2)}</td>
                        <td>{run.quality}</td>
                        <td>{run.remoteCalls}</td>
                        <td>
                          {run.error !== undefined ? (
                            <span className="lab-error-text" title={run.error}>
                              Error
                            </span>
                          ) : (
                            "OK"
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="lab-link-btn"
                            onClick={() => {
                              setSelectedRunId(selectedRunId === run.id ? null : run.id);
                            }}
                          >
                            {selectedRunId === run.id ? "Hide" : "View"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {selectedRun !== null && (
                <div className="lab-run-detail">
                  <div className="lab-result-head">
                    <div>
                      <span className="lab-eyebrow">
                        Run {selectedRun.run} · {selectedRun.questionId.toUpperCase()} · variant{" "}
                        {selectedRun.variant}
                      </span>
                      <h4>{selectedRun.question}</h4>
                    </div>
                  </div>
                  {selectedRun.error !== undefined && (
                    <div className="lab-alert lab-alert-error">
                      <AlertTriangle size={15} /> {selectedRun.error}
                    </div>
                  )}
                  {selectedRunQuestion !== undefined && (
                    <details className="lab-details">
                      <summary>Expected sources &amp; key points</summary>
                      <div className="lab-small">
                        Expected sources:{" "}
                        {selectedRunQuestion.expectedSources
                          .map(
                            (source) =>
                              `Ch. ${source.chapter}${source.title !== undefined ? ` (${source.title})` : ""}`,
                          )
                          .join("; ")}
                      </div>
                      <ul className="lab-small lab-keypoints">
                        {selectedRunQuestion.expectedPoints.map((point, index) => (
                          <li key={index}>{point}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <div className="lab-answer">
                    {selectedRun.answer !== "" ? selectedRun.answer : "(no answer recorded)"}
                  </div>
                  {selectedRun.exam !== undefined && selectedRun.exam !== "" && (
                    <>
                      <h4 className="lab-subhead">Examiner review</h4>
                      <div className="lab-answer lab-answer-secondary">{selectedRun.exam}</div>
                    </>
                  )}
                  {selectedRunQuestion !== undefined && selectedRun.answer !== "" && (
                    <p className="lab-muted lab-small">
                      Keyword coverage score (no LLM judge):{" "}
                      {heuristicQuality(selectedRunQuestion, selectedRun.answer)} / 100 · recorded
                      quality {selectedRun.quality} / 100
                      {selectedRun.judgeInputTokens !== undefined
                        ? ` · judge ${selectedRun.judgeInputTokens.toLocaleString()} in / ${(selectedRun.judgeOutputTokens ?? 0).toLocaleString()} out · ${formatUsd(selectedRun.judgeCostUsd ?? null)}`
                        : ""}
                    </p>
                  )}
                  <div className="lab-small lab-muted">
                    Retrieved refs:{" "}
                    {selectedRun.retrievedRefs.length === 0
                      ? "—"
                      : selectedRun.retrievedRefs
                          .map(
                            (ref) =>
                              `Ch. ${ref.chapter}${ref.title !== undefined ? ` (${ref.title})` : ""}`,
                          )
                          .join("; ")}
                  </div>
                  {selectedRun.steps.length > 0 && (
                    <details className="lab-details">
                      <summary>
                        Audit trace ({selectedRun.steps.length} steps: retrievals, memory
                        reads/writes, model calls)
                      </summary>
                      <pre className="lab-pre lab-pre-small">
                        {selectedRun.steps
                          .map((step, index) => {
                            const tokens =
                              step.inputTokens > 0 || step.outputTokens > 0
                                ? ` · ${step.inputTokens} in / ${step.outputTokens} out`
                                : "";
                            const refs =
                              step.refs.length > 0
                                ? ` · refs: ${step.refs.map((ref) => ref.label).join(", ")}`
                                : "";
                            const memories =
                              step.memoryIds.length > 0
                                ? ` · memory ids: ${step.memoryIds.join(", ")}`
                                : "";
                            return `${index + 1}. [${step.agent}] ${step.action} (${step.engine})${tokens} · ${formatMs(step.latencyMs)} · calls ${step.remoteCalls}${refs}${memories}${
                              step.detail !== undefined ? ` · ${step.detail}` : ""
                            }${step.usedInAnswer === true ? " · used in answer" : ""}${
                              step.text !== undefined ? `\n   ${step.text}` : ""
                            }`;
                          })
                          .join("\n")}
                      </pre>
                    </details>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
