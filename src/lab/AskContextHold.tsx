import { History } from "./icons";
import {
  MAX_CLUSTER_CONTEXT_CHAT_LIMIT,
  MIN_CLUSTER_CONTEXT_CHAT_LIMIT,
  clampClusterContextLimit,
} from "./chatContext";

interface AskContextHoldProps {
  readonly enabled: boolean;
  readonly limit: number;
  readonly disabled?: boolean;
  readonly onToggle: (enabled: boolean) => void;
  readonly onLimitChange: (limit: number) => void;
}

/**
 * Composer toggle for holding recent same-cluster chats as context for the
 * next question, with a stepper that adjusts the count from 1 to 20.
 */
export function AskContextHold({
  enabled,
  limit,
  disabled = false,
  onToggle,
  onLimitChange,
}: AskContextHoldProps) {
  const safeLimit = clampClusterContextLimit(limit);
  return (
    <div
      className={`lab-ask-hold ${enabled ? "is-active" : ""}`}
      title={
        enabled
          ? `Holding the last ${safeLimit} chat${safeLimit === 1 ? "" : "s"} from the same cluster as context.`
          : `Hold the last ${safeLimit} chat${safeLimit === 1 ? "" : "s"} from the same cluster as context.`
      }
    >
      <button
        type="button"
        role="switch"
        className="lab-ask-hold-toggle"
        aria-checked={enabled}
        aria-label="Hold recent same-cluster chats as context"
        disabled={disabled}
        onClick={() => {
          onToggle(!enabled);
        }}
      >
        <History size={13} aria-hidden />
        <span>Hold context</span>
        <span className="lab-ask-switch" aria-hidden="true">
          <span className="lab-ask-switch-thumb" />
        </span>
      </button>
      <div
        className="lab-ask-hold-stepper"
        role="group"
        aria-label="Recent same-cluster chats to hold"
      >
        <button
          type="button"
          className="lab-ask-hold-step"
          aria-label="Hold fewer chats"
          disabled={disabled || safeLimit <= MIN_CLUSTER_CONTEXT_CHAT_LIMIT}
          onClick={() => {
            onLimitChange(clampClusterContextLimit(safeLimit - 1));
          }}
        >
          −
        </button>
        <span
          className="lab-ask-hold-count"
          aria-live="polite"
          aria-label={`${safeLimit} chats`}
        >
          {safeLimit}
        </span>
        <button
          type="button"
          className="lab-ask-hold-step"
          aria-label="Hold more chats"
          disabled={disabled || safeLimit >= MAX_CLUSTER_CONTEXT_CHAT_LIMIT}
          onClick={() => {
            onLimitChange(clampClusterContextLimit(safeLimit + 1));
          }}
        >
          +
        </button>
      </div>
    </div>
  );
}
