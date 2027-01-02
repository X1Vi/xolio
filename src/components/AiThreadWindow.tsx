import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { CUSTOM_QUESTION_INSTRUCTION, PROMPT_ACTIONS, type PromptAction } from '../ai/prompt';
import { getPreset, resolveModelName } from '../ai/providers';
import { simplifyPassage } from '../ai/selection';
import { validateConfig, type AiConfigState } from '../ai/settings';
import { useAiThread } from '../ai/useAiThread';
import type { SelectionInfo } from '../lib/marks';
import { MarkdownText } from './MarkdownText';

const QUICK_ACTION_IDS: readonly string[] = [
  'explain',
  'teach-equation',
  'simplify',
  'keypoints',
];
const QUICK_ACTIONS = PROMPT_ACTIONS.filter((action) => QUICK_ACTION_IDS.includes(action.id));
const WINDOW_WIDTH = 384;
const WINDOW_HEIGHT = 512;
const VIEWPORT_MARGIN = 12;

interface AiThreadWindowProps {
  readonly selection: SelectionInfo;
  readonly ai: AiConfigState;
  readonly onClose: () => void;
  readonly onExpand: () => void;
}

interface FloatPosition {
  readonly x: number;
  readonly y: number;
}

interface DragState {
  readonly startX: number;
  readonly startY: number;
  readonly originX: number;
  readonly originY: number;
}

function initialPosition(): FloatPosition {
  const panelWidth = Math.min(WINDOW_WIDTH, Math.max(240, window.innerWidth - VIEWPORT_MARGIN * 2));
  const panelHeight = Math.min(
    WINDOW_HEIGHT,
    Math.max(280, window.innerHeight - VIEWPORT_MARGIN * 2),
  );
  return {
    x: Math.max(VIEWPORT_MARGIN, window.innerWidth - panelWidth - 20),
    y: Math.max(VIEWPORT_MARGIN, Math.min(76, window.innerHeight - panelHeight - VIEWPORT_MARGIN)),
  };
}

function DragGrip() {
  return (
    <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="4" r="1.3" />
      <circle cx="9" cy="4" r="1.3" />
      <circle cx="3" cy="8" r="1.3" />
      <circle cx="9" cy="8" r="1.3" />
      <circle cx="3" cy="12" r="1.3" />
      <circle cx="9" cy="12" r="1.3" />
    </svg>
  );
}

/** Compact, draggable, multi-turn Ask AI window tied to the selected passage. */
export function AiThreadWindow({ selection, ai, onClose, onExpand }: AiThreadWindowProps) {
  const { config } = ai;
  const validation = validateConfig(config);
  const preset = getPreset(config.providerId);
  const modelName = resolveModelName(config);
  const { turns, active, busy, ask, stop, clear } = useAiThread(config);
  const [question, setQuestion] = useState('');
  const [position, setPosition] = useState<FloatPosition>(() => initialPosition());
  const [dragging, setDragging] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const trackedSelectionRef = useRef(selection.text.trim());
  const selectionText = selection.text.trim();
  const hasSelection = selectionText !== '';

  const clampPosition = useCallback((next: FloatPosition): FloatPosition => {
    const measuredWidth = panelRef.current?.offsetWidth ?? 0;
    const measuredHeight = panelRef.current?.offsetHeight ?? 0;
    const panelWidth =
      measuredWidth > 0
        ? measuredWidth
        : Math.min(WINDOW_WIDTH, Math.max(240, window.innerWidth - VIEWPORT_MARGIN * 2));
    const panelHeight =
      measuredHeight > 0
        ? measuredHeight
        : Math.min(WINDOW_HEIGHT, Math.max(280, window.innerHeight - VIEWPORT_MARGIN * 2));
    const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - panelWidth - VIEWPORT_MARGIN);
    const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - panelHeight - VIEWPORT_MARGIN);
    return {
      x: Math.min(Math.max(VIEWPORT_MARGIN, Math.round(next.x)), maxX),
      y: Math.min(Math.max(VIEWPORT_MARGIN, Math.round(next.y)), maxY),
    };
  }, []);

  useEffect(() => {
    if (trackedSelectionRef.current === selectionText) {
      return;
    }
    trackedSelectionRef.current = selectionText;
    setQuestion('');
    clear();
  }, [clear, selectionText]);

  useEffect(() => {
    const handleResize = (): void => {
      setPosition((current) => clampPosition(current));
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [clampPosition]);

  useEffect(() => {
    const messages = messagesRef.current;
    if (messages === null) {
      return;
    }
    messages.scrollTop = messages.scrollHeight;
  }, [active?.answer, active?.error, active?.id, active?.status, turns.length]);

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) {
        return;
      }
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('button') !== null &&
        target.closest('[data-ai-drag-handle]') === null
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      dragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        originX: position.x,
        originY: position.y,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is unavailable in some test environments.
      }
      setDragging(true);
    },
    [position.x, position.y],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (drag === null) {
        return;
      }
      setPosition(
        clampPosition({
          x: drag.originX + (event.clientX - drag.startX),
          y: drag.originY + (event.clientY - drag.startY),
        }),
      );
    },
    [clampPosition],
  );

  const handlePointerEnd = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (drag === null) {
      return;
    }
    dragRef.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore when pointer capture was not acquired.
    }
  }, []);

  const moveWithKeyboard = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const step = event.shiftKey ? 32 : 12;
      let deltaX = 0;
      let deltaY = 0;
      switch (event.key) {
        case 'ArrowLeft':
          deltaX = -step;
          break;
        case 'ArrowRight':
          deltaX = step;
          break;
        case 'ArrowUp':
          deltaY = -step;
          break;
        case 'ArrowDown':
          deltaY = step;
          break;
        default:
          return;
      }
      event.preventDefault();
      setPosition((current) => clampPosition({ x: current.x + deltaX, y: current.y + deltaY }));
    },
    [clampPosition],
  );

  const sendQuestion = useCallback(() => {
    const trimmed = question.trim();
    if (trimmed === '' || !hasSelection || busy) {
      return;
    }
    if (validation !== null) {
      onExpand();
      return;
    }
    setQuestion('');
    ask(selection.text, CUSTOM_QUESTION_INSTRUCTION, trimmed);
  }, [ask, busy, hasSelection, onExpand, question, selection.text, validation]);

  const runQuickAction = useCallback(
    (action: PromptAction) => {
      if (!hasSelection || busy) {
        return;
      }
      if (validation !== null) {
        onExpand();
        return;
      }
      const passage = action.id === 'simplify' ? simplifyPassage(selection) : selection.text;
      const instruction =
        action.id === 'simplify'
          ? `${action.instruction} Rewrite only the marked passage; use the surrounding context only to preserve meaning.`
          : action.instruction;
      setQuestion('');
      ask(passage, instruction, '', action.label);
    },
    [ask, busy, hasSelection, onExpand, selection, validation],
  );

  const canAsk = hasSelection && question.trim() !== '' && !busy && validation === null;
  const showEmpty = turns.length === 0 && active === null;

  return (
    <aside
      ref={panelRef}
      className={`ai-thread${dragging ? ' is-dragging' : ''}`}
      role="dialog"
      aria-label="Ask AI thread"
      style={{ left: `${String(position.x)}px`, top: `${String(position.y)}px` }}
    >
      <div
        className="ai-thread-header"
        onPointerDown={startDrag}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        <button
          type="button"
          className="ai-thread-drag-handle"
          data-ai-drag-handle="true"
          aria-label="Move Ask AI window"
          title="Drag to move; arrow keys also move"
          onPointerDown={startDrag}
          onKeyDown={moveWithKeyboard}
        >
          <DragGrip />
        </button>
        <div className="ai-thread-heading">
          <div className="ai-thread-title-row">
            <span className="ai-thread-title">Ask AI</span>
            <span className="ai-thread-badge">Thread</span>
          </div>
          <span className="ai-thread-subtitle">{`${preset.label} · ${modelName}`}</span>
        </div>
        <div className="ai-thread-header-actions">
          <button
            type="button"
            className="ai-thread-mini"
            onClick={onExpand}
            aria-label="Open full Ask AI panel"
          >
            Expand
          </button>
          <button
            type="button"
            className="ai-thread-close"
            onClick={onClose}
            aria-label="Close Ask AI thread"
          >
            ×
          </button>
        </div>
      </div>

      <div className="ai-thread-body">
        <section className="ai-thread-selection" aria-label="Selected text">
          <span className="ai-section-label">Selected text</span>
          {hasSelection ? (
            <blockquote className="ai-quote ai-thread-quote">{selection.text}</blockquote>
          ) : (
            <p className="ai-hint">Select a passage in the book to ask about it.</p>
          )}
        </section>

        <div
          className="ai-thread-messages"
          ref={messagesRef}
          aria-live="polite"
          aria-label="Conversation"
        >
          {showEmpty && (
            <div className="ai-thread-empty">
              <strong>Ask a short question about this passage.</strong>
              <span>Follow-ups keep the thread context, so you can dig in one step at a time.</span>
            </div>
          )}
          {turns.map((turn) => (
            <div className="ai-thread-turn" key={turn.id}>
              <div className="ai-thread-msg ai-thread-msg-user">
                <span className="ai-thread-msg-role">You</span>
                <div className="ai-thread-bubble">{turn.request}</div>
              </div>
              <div className="ai-thread-msg ai-thread-msg-assistant">
                <span className="ai-thread-msg-role">AI</span>
                {turn.answer !== '' && (
                  <div className="ai-thread-answer">
                    <MarkdownText text={turn.answer} className="ai-answer" />
                  </div>
                )}
                {turn.error !== null && <div className="ai-error">{turn.error}</div>}
              </div>
            </div>
          ))}
          {active !== null && (
            <div className="ai-thread-turn">
              <div className="ai-thread-msg ai-thread-msg-user">
                <span className="ai-thread-msg-role">You</span>
                <div className="ai-thread-bubble">{active.request}</div>
              </div>
              <div className="ai-thread-msg ai-thread-msg-assistant">
                <span className="ai-thread-msg-role">AI</span>
                {active.answer !== '' && (
                  <div className="ai-thread-answer">
                    <MarkdownText text={active.answer} className="ai-answer" />
                    {active.status === 'streaming' && (
                      <span className="ai-thread-cursor" aria-hidden="true" />
                    )}
                  </div>
                )}
                {active.error !== null && <div className="ai-error">{active.error}</div>}
                {active.answer === '' && active.error === null && (
                  <div className="ai-thread-answer ai-thread-thinking">
                    {active.status === 'streaming' ? 'Thinking…' : 'Waiting…'}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="ai-thread-composer">
        {validation !== null && (
          <div className="ai-thread-setup" role="status">
            <span>{validation}</span>
            <button type="button" className="ai-thread-mini" onClick={onExpand}>
              Open setup
            </button>
          </div>
        )}
        <div className="ai-thread-quick" aria-label="Quick actions">
          {QUICK_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              className="ai-thread-quick-btn"
              disabled={!hasSelection || busy || validation !== null}
              onClick={() => {
                runQuickAction(action);
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
        <div className="ai-thread-form">
          <textarea
            className="ai-thread-input"
            rows={1}
            value={question}
            aria-label="Ask a short question"
            placeholder="Ask a short question…"
            autoFocus
            onChange={(event) => {
              setQuestion(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                sendQuestion();
              }
            }}
          />
          {busy && active?.status === 'streaming' ? (
            <button type="button" className="primary-button ai-thread-send" onClick={stop}>
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="primary-button ai-thread-send"
              disabled={!canAsk}
              onClick={sendQuestion}
            >
              Ask
            </button>
          )}
        </div>
      </footer>
    </aside>
  );
}
