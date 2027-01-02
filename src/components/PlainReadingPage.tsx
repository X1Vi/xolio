import katex from 'katex';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { describeAiError } from '../ai/errors';
import { getPlainEdition, MAX_PLAIN_SOURCE_CHARS } from '../ai/plainEdition';
import { getPreset, resolveModelName } from '../ai/providers';
import { validateConfig } from '../ai/settings';
import type { AiConfig } from '../ai/types';
import type { AiReaderContext } from '../lib/marks';
import {
  conciseMarkdown,
  matchPlainTerms,
  PLAIN_READING_LEVELS,
  PLAIN_READING_LEVEL_LABELS,
  PLAIN_READING_LEVEL_SHORT_LABELS,
  PLAIN_TERM_KIND_LABELS,
  type PlainEdition,
  type PlainFormula,
  type PlainReadingLevel,
  type PlainTerm,
} from '../lib/plainEditionSpec';
import { UiIcon } from './UiIcon';
import '../lib/plainReading.css';

type PlainStatus = 'idle' | 'loading' | 'done' | 'error';
type ViewMode = 'simplified' | 'split' | 'original';

interface PlainReadingPageProps {
  readonly context: AiReaderContext;
  readonly config: AiConfig;
  readonly onClose: () => void;
  readonly onOpenSettings: () => void;
}

interface TermTip {
  readonly termId: string;
  readonly x: number;
  readonly y: number;
  readonly below: boolean;
  readonly pinned: boolean;
}

interface SelectedSymbol {
  readonly formulaId: string;
  readonly symbolIndex: number;
}

interface RenderedTex {
  readonly html: string | null;
  readonly error: string | null;
}

function stripMathDelimiters(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
    return trimmed.slice(2, -2).trim();
  }
  if (trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.length > 2) {
    return trimmed.slice(1, -1).trim();
  }
  if (trimmed.startsWith('\\(') && trimmed.endsWith('\\)')) {
    return trimmed.slice(2, -2).trim();
  }
  if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]')) {
    return trimmed.slice(2, -2).trim();
  }
  return trimmed;
}

function renderTex(tex: string, displayMode: boolean): RenderedTex {
  try {
    const html = katex.renderToString(stripMathDelimiters(tex), {
      displayMode,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxExpand: 1_000,
    });
    return { html, error: null };
  } catch (cause) {
    return {
      html: null,
      error: cause instanceof Error ? cause.message : 'Could not render this expression.',
    };
  }
}

function Tex({
  tex,
  block = false,
  className,
}: {
  readonly tex: string;
  readonly block?: boolean;
  readonly className?: string | undefined;
}): ReactNode {
  const rendered = useMemo(() => renderTex(tex, block), [tex, block]);
  if (rendered.html === null) {
    return (
      <code className={className ?? 'plain-tex-fallback'} title={rendered.error ?? undefined}>
        {tex}
      </code>
    );
  }
  const classes = [block ? 'plain-formula-math' : 'plain-inline-tex', className ?? '']
    .filter(Boolean)
    .join(' ');
  return <span className={classes} dangerouslySetInnerHTML={{ __html: rendered.html }} />;
}

function positionTermTip(
  termId: string,
  element: HTMLElement,
  pinned: boolean,
): TermTip {
  const rect = element.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const popoverWidth = Math.min(352, Math.max(240, viewportWidth - 24));
  const half = popoverWidth / 2;
  const minX = half + 12;
  const maxX = viewportWidth - half - 12;
  const center = rect.left + rect.width / 2;
  const x = maxX <= minX ? viewportWidth / 2 : Math.min(Math.max(center, minX), maxX);
  const roomBelow = window.innerHeight - rect.bottom;
  const below = roomBelow >= 220 || rect.top < 220;
  return {
    termId,
    x,
    y: below ? rect.bottom + 10 : rect.top - 10,
    below,
    pinned,
  };
}

interface TermTextProps {
  readonly text: string;
  readonly terms: readonly PlainTerm[];
  readonly activeTermId: string | null;
  readonly onHoverTerm: (termId: string, element: HTMLElement) => void;
  readonly onLeaveTerm: () => void;
  readonly onTogglePin: (termId: string, element: HTMLElement) => void;
}

function TermText(props: TermTextProps): ReactNode {
  const { text, terms, activeTermId, onHoverTerm, onLeaveTerm, onTogglePin } = props;
  const segments = useMemo(() => matchPlainTerms(text, terms), [text, terms]);
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === 'text') {
          return <Fragment key={`text-${String(index)}`}>{segment.text}</Fragment>;
        }
        const active = activeTermId === segment.termId;
        return (
          <button
            key={`${segment.termId}-${String(index)}`}
            type="button"
            className={`plain-term${active ? ' plain-term-active' : ''}`}
            aria-label={`${segment.text}: definition`}
            aria-expanded={active}
            aria-haspopup="dialog"
            onMouseEnter={(event) => {
              onHoverTerm(segment.termId, event.currentTarget);
            }}
            onMouseLeave={onLeaveTerm}
            onFocus={(event) => {
              onHoverTerm(segment.termId, event.currentTarget);
            }}
            onBlur={onLeaveTerm}
            onClick={(event) => {
              onTogglePin(segment.termId, event.currentTarget);
            }}
          >
            {segment.text}
          </button>
        );
      })}
    </>
  );
}

function FormulaBlock({
  formula,
  definitionsOn,
  selectedSymbol,
  onSelectSymbol,
}: {
  readonly formula: PlainFormula;
  readonly definitionsOn: boolean;
  readonly selectedSymbol: SelectedSymbol | null;
  readonly onSelectSymbol: (next: SelectedSymbol | null) => void;
}): ReactNode {
  const selected =
    selectedSymbol !== null && selectedSymbol.formulaId === formula.id
      ? (formula.symbols[selectedSymbol.symbolIndex] ?? null)
      : null;
  return (
    <figure className="plain-formula">
      <div className="plain-formula-source">
        <Tex tex={formula.source} block />
      </div>
      <figcaption>
        <p className="plain-formula-meaning">
          <span className="plain-formula-label">In words</span>
          {formula.plainMeaning}
        </p>
        {definitionsOn && formula.symbols.length > 0 && (
          <>
            <div className="plain-symbol-chips" aria-label="Formula symbols">
              {formula.symbols.map((symbol, index) => {
                const active =
                  selected !== null &&
                  selected.tex === symbol.tex &&
                  selected.name === symbol.name;
                return (
                  <button
                    key={`${formula.id}-${String(index)}`}
                    type="button"
                    className={`plain-symbol-chip${active ? ' plain-symbol-chip-active' : ''}`}
                    aria-pressed={active}
                    aria-label={`${symbol.name}: ${symbol.meaning}`}
                    onClick={() => {
                      onSelectSymbol(
                        active ? null : { formulaId: formula.id, symbolIndex: index },
                      );
                    }}
                  >
                    <Tex tex={symbol.tex} className="plain-symbol-tex" />
                    <span>{symbol.name}</span>
                  </button>
                );
              })}
            </div>
            {selected !== null && (
              <p className="plain-symbol-detail" role="status">
                <strong>{selected.name}</strong>
                {' — '}
                {selected.meaning}
                {selected.unit !== '' ? ` (unit: ${selected.unit})` : ''}
              </p>
            )}
          </>
        )}
      </figcaption>
    </figure>
  );
}

function downloadConciseEdition(edition: PlainEdition, label: string): void {
  const markdown = conciseMarkdown(edition);
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const slug =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'passage';
  const link = document.createElement('a');
  link.href = url;
  link.download = `xolio-concise-${slug}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function PlainReadingPage(props: PlainReadingPageProps): ReactNode {
  const { context, config, onClose, onOpenSettings } = props;
  const [status, setStatus] = useState<PlainStatus>('idle');
  const [edition, setEdition] = useState<PlainEdition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState<PlainReadingLevel>('some');
  const [view, setView] = useState<ViewMode>('simplified');
  const [definitionsOn, setDefinitionsOn] = useState(true);
  const [termTip, setTermTip] = useState<TermTip | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<SelectedSymbol | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const closeTimerRef = useRef<number | null>(null);
  const validation = validateConfig(config);
  const preset = getPreset(config.providerId);
  const modelName = resolveModelName(config);
  const source = useMemo(() => context.text.trim(), [context.text]);
  const truncated = source.length > MAX_PLAIN_SOURCE_CHARS;
  const hasTermTip = termTip !== null;

  const cancelClose = useCallback((): void => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback((): void => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      setTermTip((current) => (current?.pinned === true ? current : null));
      closeTimerRef.current = null;
    }, 180);
  }, [cancelClose]);

  const load = useCallback(
    (force: boolean): void => {
      if (validation !== null) {
        setStatus('idle');
        setEdition(null);
        setError(null);
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      runIdRef.current += 1;
      const runId = runIdRef.current;
      cancelClose();
      setTermTip(null);
      setSelectedSymbol(null);
      setStatus('loading');
      setEdition(null);
      setError(null);
      void getPlainEdition(
        config,
        { text: context.text, label: context.label, level },
        { force, signal: controller.signal },
      )
        .then((next) => {
          if (runIdRef.current !== runId) {
            return;
          }
          setEdition(next);
          setStatus('done');
        })
        .catch((cause: unknown) => {
          if (runIdRef.current !== runId) {
            return;
          }
          setError(describeAiError(cause));
          setStatus('error');
        });
    },
    [cancelClose, config, context.label, context.text, level, validation],
  );

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      load(false);
    }, 0);
    return () => {
      window.clearTimeout(timeout);
      abortRef.current?.abort();
      runIdRef.current += 1;
    };
  }, [load]);

  useEffect(
    () => () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && document.querySelector('.plain-term-popover') === null) {
        onClose();
      }
    };
    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('keydown', handler);
    };
  }, [onClose]);

  useEffect(() => {
    if (!hasTermTip) {
      return;
    }
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Element)) {
        setTermTip(null);
        return;
      }
      if (
        target.closest('.plain-term-popover') !== null ||
        target.closest('.plain-term') !== null ||
        target.closest('.plain-glossary-term') !== null
      ) {
        return;
      }
      setTermTip(null);
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setTermTip(null);
      }
    };
    const handleViewportChange = (event?: Event): void => {
      const target = event?.target;
      if (target instanceof Element && target.closest('.plain-term-popover') !== null) {
        return;
      }
      setTermTip(null);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleViewportChange, true);
    window.addEventListener('resize', handleViewportChange);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleViewportChange, true);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [hasTermTip]);

  const hoverTerm = useCallback(
    (termId: string, element: HTMLElement): void => {
      cancelClose();
      setTermTip((current) => {
        if (current?.pinned === true && current.termId !== termId) {
          return current;
        }
        return positionTermTip(termId, element, false);
      });
    },
    [cancelClose],
  );

  const togglePinTerm = useCallback(
    (termId: string, element: HTMLElement): void => {
      cancelClose();
      setTermTip((current) => {
        if (current?.termId === termId && current.pinned) {
          return null;
        }
        return positionTermTip(termId, element, true);
      });
    },
    [cancelClose],
  );

  const termById = useMemo(() => {
    const map = new Map<string, PlainTerm>();
    if (edition !== null) {
      for (const term of edition.terms) {
        map.set(term.id, term);
      }
    }
    return map;
  }, [edition]);
  const activeTerm = termTip === null ? undefined : termById.get(termTip.termId);

  const handleClosePopover = useCallback((): void => {
    cancelClose();
    setTermTip(null);
  }, [cancelClose]);

  const handleSetDefinitions = (next: boolean): void => {
    cancelClose();
    setTermTip(null);
    setSelectedSymbol(null);
    setDefinitionsOn(next);
  };

  const handleSetLevel = (next: PlainReadingLevel): void => {
    if (next === level) {
      return;
    }
    setLevel(next);
  };

  const showOriginal = view === 'split' || view === 'original';
  const showSimplified = view === 'split' || view === 'simplified';

  return (
    <section
      className="plain-reading-page"
      role="dialog"
      aria-modal="true"
      aria-label="Plain reading"
    >
      <header className="plain-header">
        <button type="button" className="icon-button" onClick={onClose}>
          <UiIcon name="arrow-left" />
          <span className="action-label">Back to book</span>
        </button>
        <div className="plain-title-block">
          <h1 className="plain-title">Plain reading</h1>
          <span className="plain-subtitle">
            {`${context.label} · ${preset.label} · ${modelName}`}
          </span>
        </div>
        <div className="plain-toolbar" role="group" aria-label="Plain reading controls">
          <div className="plain-segmented" role="group" aria-label="Reading view">
            {(
              [
                ['simplified', 'Simplified'],
                ['split', 'Side by side'],
                ['original', 'Original'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={view === mode ? 'plain-tool is-active' : 'plain-tool'}
                aria-pressed={view === mode}
                onClick={() => {
                  setView(mode);
                  if (mode === 'original') {
                    cancelClose();
                    setTermTip(null);
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={definitionsOn && view !== 'original' ? 'plain-tool plain-toggle is-on' : 'plain-tool plain-toggle'}
            aria-pressed={definitionsOn && view !== 'original'}
            disabled={view === 'original'}
            title={
              view === 'original'
                ? 'Switch to Simplified to see definitions'
                : 'Show or hide term definitions'
            }
            onClick={() => {
              handleSetDefinitions(!definitionsOn);
            }}
          >
            {`Definitions: ${definitionsOn ? 'On' : 'Off'}`}
          </button>

          <div className="plain-levels" role="group" aria-label="Explain for">
            <span className="plain-control-label">Explain for</span>
            {PLAIN_READING_LEVELS.map((item) => (
              <button
                key={item}
                type="button"
                className={level === item ? 'plain-tool is-active' : 'plain-tool'}
                aria-pressed={level === item}
                title={PLAIN_READING_LEVEL_LABELS[item]}
                onClick={() => {
                  handleSetLevel(item);
                }}
              >
                {PLAIN_READING_LEVEL_SHORT_LABELS[item]}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="plain-tool"
            disabled={status === 'loading' || validation !== null}
            title="Generate this page again, ignoring the session cache"
            onClick={() => {
              load(true);
            }}
          >
            Rebuild
          </button>
          <button
            type="button"
            className="plain-tool"
            disabled={edition === null}
            onClick={() => {
              if (edition !== null) {
                downloadConciseEdition(edition, context.label);
              }
            }}
          >
            Export concise
          </button>
        </div>
      </header>

      <div
        className="plain-body"
        onScroll={() => {
          if (termTip !== null) {
            cancelClose();
            setTermTip(null);
          }
        }}
      >
        {validation !== null && (
          <div className="plain-setup">
            <p className="ai-warning">
              {`${validation} Plain reading uses the same AI provider as Ask AI.`}
            </p>
            <button type="button" className="primary-button" onClick={onOpenSettings}>
              Set up AI provider
            </button>
          </div>
        )}

        {validation === null && status === 'loading' && (
          <p className="plain-status" role="status">
            Simplifying this page and defining its terms…
          </p>
        )}

        {validation === null && status === 'error' && (
          <div className="plain-error" role="alert">
            <p>{error ?? 'Could not build the simplified page.'}</p>
            <button
              type="button"
              className="primary-button"
              onClick={() => {
                load(true);
              }}
            >
              Try again
            </button>
          </div>
        )}

        {validation === null && status === 'done' && edition !== null && (
          <div className={`plain-layout plain-layout-${view}`}>
            {showOriginal && (
              <section className="plain-column plain-column-original" aria-label="Original text">
                <div className="plain-column-head">
                  <span className="ai-section-label">Original</span>
                  <span className="ai-hint">{context.label}</span>
                </div>
                <div className="plain-paper plain-original-text">{context.text.trim()}</div>
              </section>
            )}

            {showSimplified && (
              <section className="plain-column plain-column-simplified" aria-label="Simplified text">
                <div className="plain-column-head">
                  <span className="ai-section-label">Simplified</span>
                  <span className="ai-hint">
                    {definitionsOn
                      ? 'Tap or hover a dotted term for its meaning'
                      : 'Concise reading · definitions off'}
                  </span>
                </div>

                <article className="plain-paper plain-simplified-paper">
                  {edition.paragraphs.map((paragraph, index) => (
                    <p key={`paragraph-${String(index)}`} className="plain-paragraph">
                      {definitionsOn ? (
                        <TermText
                          text={paragraph}
                          terms={edition.terms}
                          activeTermId={termTip?.termId ?? null}
                          onHoverTerm={hoverTerm}
                          onLeaveTerm={scheduleClose}
                          onTogglePin={togglePinTerm}
                        />
                      ) : (
                        paragraph
                      )}
                    </p>
                  ))}

                  {edition.formulas.map((formula) => (
                    <FormulaBlock
                      key={formula.id}
                      formula={formula}
                      definitionsOn={definitionsOn}
                      selectedSymbol={selectedSymbol}
                      onSelectSymbol={setSelectedSymbol}
                    />
                  ))}

                  {definitionsOn && edition.terms.length > 0 && (
                    <details className="plain-glossary">
                      <summary>{`Glossary · ${String(edition.terms.length)} terms`}</summary>
                      <ul>
                        {edition.terms.map((term) => (
                          <li key={term.id}>
                            <button
                              type="button"
                              className={
                                termTip?.termId === term.id
                                  ? 'plain-glossary-term plain-glossary-term-active'
                                  : 'plain-glossary-term'
                              }
                              aria-expanded={termTip?.termId === term.id}
                              onClick={(event) => {
                                togglePinTerm(term.id, event.currentTarget);
                              }}
                            >
                              {term.term}
                            </button>
                            <span>{term.definition}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  {edition.warnings.length > 0 && (
                    <div className="plain-warnings" role="status" aria-label="Checks to review">
                      <strong>Checks to review</strong>
                      <ul>
                        {edition.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {truncated && (
                    <p className="ai-hint">
                      {`Plain reading used ${MAX_PLAIN_SOURCE_CHARS.toLocaleString()} characters around the middle of this passage so the response fits.`}
                    </p>
                  )}

                  <p className="ai-hint plain-footnote">
                    AI simplified this page and can make mistakes. Compare important numbers,
                    claims, and formulas with the original.
                  </p>
                </article>
              </section>
            )}
          </div>
        )}
      </div>

      {termTip !== null &&
        activeTerm !== undefined &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={`plain-term-popover${termTip.below ? '' : ' plain-term-popover-above'}`}
            role="dialog"
            aria-label={`${activeTerm.term} definition`}
            style={{ left: termTip.x, top: termTip.y }}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
          >
            <div className="plain-term-popover-head">
              <span className="plain-term-kind">{PLAIN_TERM_KIND_LABELS[activeTerm.kind]}</span>
              <strong className="plain-term-title">{activeTerm.term}</strong>
              <button
                type="button"
                className="plain-term-close"
                aria-label="Close definition"
                onClick={handleClosePopover}
              >
                ×
              </button>
            </div>
            <p className="plain-term-definition">{activeTerm.definition}</p>
            {activeTerm.detail !== '' && (
              <p className="plain-term-detail">{activeTerm.detail}</p>
            )}
          </div>,
          document.body,
        )}
    </section>
  );
}
