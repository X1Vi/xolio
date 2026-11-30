import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { describeAiError } from '../ai/errors';
import { getPreset, resolveModelName } from '../ai/providers';
import { validateConfig } from '../ai/settings';
import {
  MAX_TRANSLATE_CHARS,
  translatePassage,
  translationInput,
  type PassageTranslation,
} from '../ai/translate';
import type { AiConfig } from '../ai/types';
import type { AiReaderContext } from '../lib/marks';
import { UiIcon } from './UiIcon';

type TranslateStatus = 'idle' | 'loading' | 'done' | 'error';

interface WordTip {
  readonly meaning: string;
  readonly x: number;
  readonly y: number;
  readonly below: boolean;
}

interface TranslatePageProps {
  readonly context: AiReaderContext;
  readonly config: AiConfig;
  readonly onClose: () => void;
  readonly onOpenSettings: () => void;
}

function cleanWord(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}'’-]+/gu, '');
}

function findMeaning(glossary: ReadonlyMap<string, string>, word: string): string | null {
  const direct = glossary.get(word);
  if (direct !== undefined) {
    return direct;
  }
  const parts = word.split(/['’]/);
  for (let index = 1; index < parts.length; index += 1) {
    const suffix = parts.slice(index).join("'");
    const meaning = glossary.get(suffix);
    if (meaning !== undefined) {
      return meaning;
    }
  }
  return null;
}

export function TranslatePage(props: TranslatePageProps) {
  const { context, config, onClose, onOpenSettings } = props;
  const [status, setStatus] = useState<TranslateStatus>('idle');
  const [result, setResult] = useState<PassageTranslation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tip, setTip] = useState<WordTip | null>(null);
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const validation = validateConfig(config);
  const preset = getPreset(config.providerId);
  const modelName = resolveModelName(config);
  const passage = useMemo(() => translationInput(context.text), [context.text]);
  const truncated = context.text.trim().length > MAX_TRANSLATE_CHARS;

  const translate = useCallback(() => {
    setResult(null);
    setTip(null);
    setError(null);
    if (validation !== null) {
      setStatus('idle');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    runIdRef.current += 1;
    const runId = runIdRef.current;
    setStatus('loading');
    void translatePassage(config, context.text, controller.signal)
      .then((next) => {
        if (runIdRef.current !== runId) {
          return;
        }
        setResult(next);
        setStatus('done');
      })
      .catch((cause: unknown) => {
        if (runIdRef.current !== runId) {
          return;
        }
        setError(describeAiError(cause));
        setStatus('error');
      });
  }, [config, context.text, validation]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      translate();
    }, 0);
    return () => {
      window.clearTimeout(timeout);
      abortRef.current?.abort();
      runIdRef.current += 1;
    };
  }, [translate]);

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('keydown', handler);
    };
  }, [onClose]);

  const glossary = useMemo(() => {
    const map = new Map<string, string>();
    if (result !== null) {
      for (const entry of result.glossary) {
        const key = cleanWord(entry.word);
        if (key !== '' && !map.has(key)) {
          map.set(key, entry.meaning);
        }
      }
    }
    return map;
  }, [result]);

  const tokens = useMemo(() => passage.split(/(\s+)/), [passage]);

  const showTip = useCallback((meaning: string, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    const margin = Math.min(170, window.innerWidth / 2);
    const below = rect.top < 96;
    setTip({
      meaning,
      x: Math.min(Math.max(rect.left + rect.width / 2, margin), window.innerWidth - margin),
      y: below ? rect.bottom : rect.top,
      below,
    });
  }, []);

  const tipFor = (meaning: string | null, token: string): string => {
    if (meaning !== null) {
      return meaning;
    }
    if (validation !== null) {
      return 'Connect an AI provider to see word meanings.';
    }
    if (status === 'loading') {
      return 'Word meanings will appear when the translation finishes.';
    }
    return `No meaning returned for “${token.trim()}”.`;
  };

  return (
    <section
      className="translate-page"
      role="dialog"
      aria-modal="true"
      aria-label="Translate page"
    >
      <header className="translate-page-header">
        <button type="button" className="icon-button" onClick={onClose}>
          <UiIcon name="arrow-left" />
          <span className="action-label">Back to book</span>
        </button>
        <div className="translate-page-title-block">
          <h1 className="translate-page-title">Translate page</h1>
          <span className="translate-page-subtitle">
            {`${context.label} · ${preset.label} · ${modelName}`}
          </span>
        </div>
        <div className="toolbar-group">
          <button
            type="button"
            className="icon-button"
            disabled={status === 'loading' || validation !== null}
            onClick={translate}
          >
            {status === 'loading' ? 'Translating…' : 'Translate again'}
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close translate page"
          >
            Close
          </button>
        </div>
      </header>

      <div className="translate-page-body" onScroll={() => { setTip(null); }}>
        <section className="translate-column translate-column-source">
          <div className="translate-column-head">
            <span className="ai-section-label">Original page</span>
            <span className="ai-hint">
              Hover, tap, or focus a word to see its meaning
            </span>
          </div>
          <div
            className="translate-paper translate-source"
            onScroll={() => {
              setTip(null);
            }}
          >
            {tokens.map((token, index) => {
              const word = cleanWord(token);
              if (word === '') {
                return token;
              }
              const meaning = findMeaning(glossary, word);
              const known = meaning !== null;
              return (
                <span
                  key={`${String(index)}-${word}`}
                  className={known ? 'translate-word translate-word-known' : 'translate-word'}
                  tabIndex={known ? 0 : -1}
                  aria-label={meaning === null ? undefined : `${token.trim()}: ${meaning}`}
                  onMouseEnter={(event) => {
                    showTip(tipFor(meaning, token), event.currentTarget);
                  }}
                  onMouseLeave={() => {
                    setTip(null);
                  }}
                  onFocus={(event) => {
                    showTip(tipFor(meaning, token), event.currentTarget);
                  }}
                  onBlur={() => {
                    setTip(null);
                  }}
                  onClick={(event) => {
                    showTip(tipFor(meaning, token), event.currentTarget);
                  }}
                >
                  {token}
                </span>
              );
            })}
          </div>
          {result !== null && result.glossary.length === 0 && (
            <p className="ai-hint">
              No word meanings were returned for this page. Choose “Translate again” to retry.
            </p>
          )}
          {truncated && (
            <p className="ai-hint">
              {`This page was shortened to ${MAX_TRANSLATE_CHARS.toLocaleString()} characters around the part you are reading.`}
            </p>
          )}
        </section>

        <section className="translate-column">
          <div className="translate-column-head">
            <span className="ai-section-label">English translation</span>
            {result !== null && (
              <span className="ai-hint">{`${String(glossary.size)} word meanings`}</span>
            )}
          </div>

          {validation !== null && (
            <div className="translate-setup">
              <p className="ai-warning">
                {`${validation} Translation needs an AI provider, the same one you use for Ask AI.`}
              </p>
              <button type="button" className="primary-button" onClick={onOpenSettings}>
                Set up AI provider
              </button>
            </div>
          )}

          {status === 'loading' && (
            <p className="ai-hint" role="status">
              Translating the page and building word meanings…
            </p>
          )}
          {error !== null && <div className="ai-error">{error}</div>}
          {result !== null && (
            <div className="translate-paper translate-result">{result.translation}</div>
          )}
          {result === null && validation === null && status !== 'loading' && error === null && (
            <p className="ai-hint">The translation will appear here.</p>
          )}
          <p className="ai-hint translate-footnote">
            Translations and word meanings are generated by AI and can be wrong. Check anything
            important against the original.
          </p>
        </section>
      </div>

      {tip !== null &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            className={tip.below ? 'translate-tooltip translate-tooltip-below' : 'translate-tooltip'}
            role="tooltip"
            style={{ left: tip.x, top: tip.y }}
          >
            {tip.meaning}
          </span>,
          document.body,
        )}
    </section>
  );
}
