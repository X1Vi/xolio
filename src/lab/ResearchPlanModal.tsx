import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clock3, Layers3, Play, Search, Sparkles, X } from "./icons";
import { estimateCostUsd } from "../context/pricing";
import { formatTokens, formatUsd } from "../context/trace";
import type { TraceStep } from "../context/types";
import type { AiConfig } from "../ai/types";
import { resolveModelName } from "../ai/providers";

const MAX_EXTRA_QUERIES = 3;

interface ResearchPlanModalProps {
  readonly question: string;
  readonly plannedQueries: readonly string[];
  readonly planStep?: TraceStep;
  readonly aiConfig: AiConfig;
  readonly scopeLabel: string;
  readonly webSearch: boolean;
  readonly webSearchAvailable: boolean;
  readonly onCancel: () => void;
  readonly onRun: (queries: readonly string[]) => void;
}

function parseEditableQueries(text: string): string[] {
  const seen = new Set<string>();
  const queries: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const cleaned = rawLine.trim().replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "");
    if (cleaned.length < 3) continue;
    const key = cleaned.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key)) continue;
    seen.add(key);
    queries.push(cleaned);
    if (queries.length >= MAX_EXTRA_QUERIES) break;
  }
  return queries;
}

export function ResearchPlanModal(props: ResearchPlanModalProps) {
  const {
    question,
    plannedQueries,
    planStep,
    aiConfig,
    scopeLabel,
    webSearch,
    webSearchAvailable,
    onCancel,
    onRun,
  } = props;
  const [queriesText, setQueriesText] = useState(() => plannedQueries.join("\n"));
  const dialogRef = useRef<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const onCancelRef = useRef(onCancel);

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    textareaRef.current?.focus();
    const handler = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onCancelRef.current();
    };
    window.addEventListener("keydown", handler);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handler);
    };
  }, []);

  const editableQueries = useMemo(() => parseEditableQueries(queriesText), [queriesText]);
  const modelName = resolveModelName(aiConfig);
  // Rough estimate for Stage 2-5: expansion, dossier, final answer, claim check.
  const estimate = useMemo(() => {
    const plannedInput = planStep?.inputTokens ?? 0;
    const plannedOutput = planStep?.outputTokens ?? 0;
    const plannedCost = planStep?.costUsd ?? 0;
    const extraQueries = editableQueries.length;
    const inputTokens = plannedInput + 1800 + extraQueries * 250 + 7000 + 9000 + 3000;
    const outputTokens = plannedOutput + 120 + 800 + 1400 + 350;
    const estimatedCost = estimateCostUsd(modelName, { inputTokens, outputTokens });
    const totalCost = estimatedCost === null ? null : plannedCost + estimatedCost;
    return {
      calls: 4,
      inputTokens,
      outputTokens,
      totalCost,
      planCost: planStep?.costUsd ?? null,
    };
  }, [editableQueries.length, modelName, planStep]);

  const content = (
    <div
      className="lab-options-backdrop lab-plan-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancelRef.current();
      }}
    >
      <section
        ref={dialogRef}
        className="lab-evidence-modal lab-plan-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lab-plan-title"
      >
        <header className="lab-evidence-head">
          <div className="lab-evidence-heading">
            <span className="lab-eyebrow">Deep research · plan first</span>
            <h2 id="lab-plan-title">Review the research plan</h2>
            <p className="lab-muted lab-small">
              The original request is always searched. Edit or remove the extra queries below, then
              approve the run.
            </p>
          </div>
          <button
            type="button"
            className="lab-options-close"
            aria-label="Close research plan"
            onClick={() => { onCancel(); }}
          >
            <X size={19} aria-hidden />
          </button>
        </header>

        <div className="lab-evidence-body lab-plan-body">
          <div className="lab-plan-meta">
            <span className="lab-chip">
              <Layers3 size={13} aria-hidden /> {scopeLabel}
            </span>
            <span className="lab-chip">
              <Sparkles size={13} aria-hidden /> {modelName}
            </span>
            {webSearch && webSearchAvailable && (
              <span className="lab-chip lab-chip-web-search">
                <Search size={13} aria-hidden /> Web search on
              </span>
            )}
          </div>

          <section className="lab-plan-section" aria-label="Original request">
            <span className="lab-plan-label">Original request</span>
            <p className="lab-plan-question">{question}</p>
          </section>

          <label className="lab-field" htmlFor="lab-plan-queries">
            <span className="lab-field-label">
              Extra search queries ({editableQueries.length}/{MAX_EXTRA_QUERIES})
            </span>
            <textarea
              ref={textareaRef}
              id="lab-plan-queries"
              className="lab-plan-textarea"
              rows={4}
              value={queriesText}
              spellCheck={false}
              placeholder={
                "One query per line — e.g.\nkey definitions\nworked example\nlimitations"
              }
              onChange={(event) => {
                setQueriesText(event.target.value);
              }}
            />
            <span className="lab-field-hint">
              One query per line. The planner suggested these; edit freely. Leave empty to search
              only your original request.
            </span>
          </label>

          <div className="lab-plan-estimate">
            <div className="lab-plan-estimate-head">
              <span>
                <Clock3 size={14} aria-hidden /> Rough estimate for the remaining run
              </span>
              <strong>{formatUsd(estimate.totalCost)}</strong>
            </div>
            <p className="lab-muted lab-small">
              About {estimate.calls} more model calls after approval · ≈
              {formatTokens(estimate.inputTokens)} input / {formatTokens(estimate.outputTokens)}{" "}
              output tokens total. Actual usage varies with source coverage, web search, and
              retries. The plan call already cost {formatUsd(estimate.planCost)}.
            </p>
          </div>
        </div>

        <footer className="lab-evidence-foot lab-plan-foot">
          <span className="lab-muted lab-small">Nothing else runs until you approve.</span>
          <div className="lab-evidence-foot-actions">
            <button type="button" className="lab-btn lab-btn-small" onClick={() => { onCancel(); }}>
              Cancel
            </button>
            <button
              type="button"
              className="lab-btn lab-btn-primary lab-btn-small"
              onClick={() => {
                onRun(editableQueries);
              }}
            >
              <Play size={14} /> Run deep research
            </button>
          </div>
        </footer>
      </section>
    </div>
  );

  return createPortal(content, document.body);
}
