import katex from 'katex';
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { formatChartValue, type ChartSpec } from './chartSpec';
import { copyTextToClipboard } from './clipboard';
import {
  parseFormulaExpression,
  sampleFormulaExpression,
  type FormulaExpressionNode,
} from './formulaExpression';
import {
  parseFormulaSpec,
  type FormulaExplore,
  type FormulaSpec,
  type FormulaVariable,
} from './formulaSpec';
import './formulaExplainer.css';

const PlotSurface = lazy(() =>
  import('./ChartPlot').then((module) => ({ default: module.PlotSurface })),
);

const MIN_PLOT_WIDTH = 280;
const DEFAULT_PLOT_WIDTH = 640;
const MAX_PLOT_WIDTH = 1000;
const PLOT_SAMPLES = 72;

interface FormulaExplainerProps {
  readonly code: string;
  readonly className?: string | undefined;
}

interface FormulaCardProps {
  readonly source: string;
  readonly spec: FormulaSpec;
  readonly className?: string | undefined;
}

interface FormulaErrorCardProps {
  readonly source: string;
  readonly error: string;
  readonly className?: string | undefined;
}

interface PlotBoundaryProps {
  readonly children: ReactNode;
}

interface PlotBoundaryState {
  readonly failed: boolean;
}

function describeError(cause: unknown): string {
  const raw =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'string'
        ? cause
        : 'Could not render this formula.';
  const clean = raw.replace(/\s+/g, ' ').trim() || 'Could not render this formula.';
  return clean.length > 200 ? `${clean.slice(0, 197)}...` : clean;
}

function useCopyFeedback(source: string): { readonly copied: boolean; readonly copy: () => void } {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const copy = useCallback((): void => {
    void copyTextToClipboard(source).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1600);
    });
  }, [source]);

  return { copied, copy };
}

function renderTex(
  tex: string,
  displayMode: boolean,
):
  | { readonly html: string; readonly error: null }
  | { readonly html: null; readonly error: string } {
  try {
    const html = katex.renderToString(tex, {
      displayMode,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxExpand: 1000,
    });
    return { html, error: null };
  } catch (cause) {
    return { html: null, error: describeError(cause) };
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
      <code className="formula-tex-error" title={rendered.error}>
        {tex}
      </code>
    );
  }
  const classes = ['formula-tex', className ?? ''].filter(Boolean).join(' ');
  return <span className={classes} dangerouslySetInnerHTML={{ __html: rendered.html }} />;
}

function TerminalDots(): ReactNode {
  return (
    <span className="formula-dots" aria-hidden="true">
      <span className="formula-dot" />
      <span className="formula-dot" />
      <span className="formula-dot" />
    </span>
  );
}

function FormulaErrorCard({ source, error, className }: FormulaErrorCardProps): ReactNode {
  const trimmed = source.trim();
  const { copied, copy } = useCopyFeedback(trimmed);
  const classes = ['formula-card', 'formula-card-invalid', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <figure className={classes} data-kind="formula" data-phase="error" aria-label="Formula error">
      <div className="formula-bar">
        <TerminalDots />
        <span className="formula-bar-title">
          <span className="formula-prompt">formula</span>
          <span className="formula-sep" aria-hidden="true">
            /
          </span>
          <span className="formula-kind">invalid</span>
        </span>
        <span className="formula-actions">
          <button type="button" className="formula-btn" onClick={copy} disabled={trimmed === ''}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </span>
      </div>
      <div className="formula-error" role="alert">
        <span className="formula-error-tag">formula error</span>
        <span className="formula-error-text">{error}</span>
      </div>
      {trimmed !== '' && (
        <pre className="formula-source">
          <code>{trimmed}</code>
        </pre>
      )}
    </figure>
  );
}

class PlotBoundary extends Component<PlotBoundaryProps, PlotBoundaryState> {
  override state: PlotBoundaryState = { failed: false };

  static getDerivedStateFromError(): PlotBoundaryState {
    return { failed: true };
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return (
        <p className="formula-plot-empty" role="alert">
          The interactive graph could not be drawn. The explanation above is still available.
        </p>
      );
    }
    return this.props.children;
  }
}

function formatAxisLabel(value: number): string {
  return formatChartValue(Number(value.toPrecision(5)));
}

function formatVariableValue(value: number, unit: string | undefined): string {
  const formatted = formatChartValue(value);
  return unit === undefined || unit === '' ? formatted : `${formatted} ${unit}`;
}

function plotWidthFor(measured: number): number {
  const safe =
    Number.isFinite(measured) && measured > 0 ? Math.round(measured) : DEFAULT_PLOT_WIDTH;
  return Math.max(MIN_PLOT_WIDTH, Math.min(MAX_PLOT_WIDTH, safe));
}

function buildExploreChartSpec(
  explore: FormulaExplore,
  ast: FormulaExpressionNode,
  values: Readonly<Record<string, number>>,
): ChartSpec | null {
  const points = sampleFormulaExpression(
    ast,
    explore.xMin,
    explore.xMax,
    values,
    PLOT_SAMPLES,
    explore.xKey,
  );
  if (points.length < 2) {
    return null;
  }
  return {
    type: 'line',
    title: explore.yLabel,
    xLabel: explore.xLabel,
    yLabel: explore.yLabel,
    labels: points.map((point) => formatAxisLabel(point.x)),
    series: [{ name: explore.yLabel, values: points.map((point) => point.y) }],
    stacked: false,
  };
}

function FormulaExplorePanel({ explore }: { readonly explore: FormulaExplore }): ReactNode {
  const parsed = useMemo(
    () =>
      parseFormulaExpression(
        explore.expression,
        explore.variables.map((variable) => variable.key),
        explore.xKey,
      ),
    [explore],
  );
  const initialValues = useMemo(() => {
    const values: Record<string, number> = {};
    for (const variable of explore.variables) {
      values[variable.key] = variable.value;
    }
    return values;
  }, [explore.variables]);
  const [values, setValues] = useState<Record<string, number>>(initialValues);
  const hostRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState(DEFAULT_PLOT_WIDTH);

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    const measure = (): void => {
      const rectWidth = host.getBoundingClientRect().width;
      const width = rectWidth > 0 ? rectWidth : host.clientWidth;
      if (width > 0) setMeasuredWidth(width);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => {
        window.removeEventListener('resize', measure);
      };
    }
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => {
      observer.disconnect();
    };
  }, []);

  const chartSpec = useMemo(() => {
    if (!parsed.ok) return null;
    return buildExploreChartSpec(explore, parsed.ast, values);
  }, [explore, parsed, values]);

  const updateVariable = useCallback((key: string, next: number): void => {
    if (!Number.isFinite(next)) return;
    setValues((current) => ({ ...current, [key]: next }));
  }, []);

  const resetValues = useCallback((): void => {
    setValues(initialValues);
  }, [initialValues]);

  const dirty = explore.variables.some((variable) => values[variable.key] !== variable.value);

  return (
    <section className="formula-section formula-explore" aria-label="Interactive graph">
      <div className="formula-section-head">
        <h4>See how it moves</h4>
        {explore.variables.length > 0 && (
          <button type="button" className="formula-reset" disabled={!dirty} onClick={resetValues}>
            Reset values
          </button>
        )}
      </div>
      <p className="formula-explore-note">
        Graph of <code>y = {explore.expression}</code>
      </p>
      {explore.variables.length > 0 && (
        <div className="formula-sliders">
          {explore.variables.map((variable: FormulaVariable) => {
            const current = values[variable.key] ?? variable.value;
            return (
              <label className="formula-slider" key={variable.key}>
                <span className="formula-slider-head">
                  <span className="formula-slider-name">
                    <Tex tex={variable.symbol} className="formula-inline-tex" />
                    <span>{variable.label}</span>
                  </span>
                  <span className="formula-slider-value">
                    {formatVariableValue(current, variable.unit)}
                  </span>
                </span>
                <input
                  type="range"
                  aria-label={`${variable.label} (${variable.key})`}
                  min={variable.min}
                  max={variable.max}
                  step={variable.step}
                  value={current}
                  onChange={(event) => {
                    updateVariable(variable.key, Number(event.target.value));
                  }}
                />
                <span className="formula-slider-range" aria-hidden="true">
                  <span>{formatVariableValue(variable.min, variable.unit)}</span>
                  <span>{formatVariableValue(variable.max, variable.unit)}</span>
                </span>
              </label>
            );
          })}
        </div>
      )}
      {!parsed.ok ? (
        <p className="formula-plot-empty" role="alert">
          Interactive graph unavailable: {parsed.error}
        </p>
      ) : chartSpec === null ? (
        <p className="formula-plot-empty" role="status">
          No finite points in this range. Try adjusting the sliders or the expression.
        </p>
      ) : (
        <div
          ref={hostRef}
          className="formula-plot-host"
          role="img"
          aria-label={`Graph of ${explore.yLabel} against ${explore.xLabel}. Adjust the sliders to update the curve.`}
        >
          <PlotBoundary>
            <Suspense fallback={<div className="formula-plot-loading">Drawing graph…</div>}>
              <PlotSurface spec={chartSpec} width={plotWidthFor(measuredWidth)} />
            </Suspense>
          </PlotBoundary>
        </div>
      )}
    </section>
  );
}

function FormulaCard({ source, spec, className }: FormulaCardProps): ReactNode {
  const [showSource, setShowSource] = useState(false);
  const { copied, copy } = useCopyFeedback(source);
  const classes = ['formula-card', className ?? ''].filter(Boolean).join(' ');
  const hasCaveats = spec.assumptions.length > 0 || spec.commonMistake !== undefined;

  return (
    <figure
      className={classes}
      data-kind="formula"
      data-phase="ready"
      aria-label={`Formula explainer: ${spec.title}`}
    >
      <div className="formula-bar">
        <TerminalDots />
        <span className="formula-bar-title">
          <span className="formula-prompt">formula</span>
          <span className="formula-sep" aria-hidden="true">
            /
          </span>
          <span className="formula-kind">explainer</span>
        </span>
        <span className="formula-actions">
          <button
            type="button"
            className="formula-btn"
            aria-pressed={showSource}
            onClick={() => {
              setShowSource((value) => !value);
            }}
          >
            {showSource ? 'Explainer' : 'Source'}
          </button>
          <button type="button" className="formula-btn" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </span>
      </div>

      {showSource ? (
        <pre className="formula-source">
          <code>{source}</code>
        </pre>
      ) : (
        <div className="formula-body">
          <header className="formula-hero">
            <span className="formula-kicker">Equation explainer</span>
            <h3 className="formula-title">{spec.title}</h3>
            <div className="formula-main">
              <Tex tex={spec.formula} block />
            </div>
            <div className="formula-plain">
              <span className="formula-plain-tag">In plain words</span>
              <p>{spec.plainMeaning}</p>
            </div>
          </header>

          <section className="formula-section formula-why">
            <h4>Why it is built this way</h4>
            <p>{spec.why}</p>
          </section>

          <section className="formula-section">
            <h4>What each symbol means</h4>
            <div className="formula-symbols">
              {spec.symbols.map((symbol, index) => (
                <div className="formula-symbol" key={`${symbol.tex}:${String(index)}`}>
                  <span className="formula-symbol-tex">
                    <Tex tex={symbol.tex} />
                  </span>
                  <div className="formula-symbol-copy">
                    <div className="formula-symbol-name">
                      <strong>{symbol.name}</strong>
                      {symbol.unit !== undefined && (
                        <span className="formula-symbol-unit">{symbol.unit}</span>
                      )}
                    </div>
                    <p>{symbol.meaning}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="formula-section">
            <h4>How it works, step by step</h4>
            <ol className="formula-steps">
              {spec.steps.map((step, index) => (
                <li className="formula-step" key={`${step.title}:${String(index)}`}>
                  <span className="formula-step-num" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div className="formula-step-body">
                    <h5>{step.title}</h5>
                    <div className="formula-step-tex">
                      <Tex tex={step.tex} />
                    </div>
                    <p>{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          {spec.explore !== undefined && <FormulaExplorePanel explore={spec.explore} />}

          {spec.example !== undefined && (
            <section className="formula-section">
              <h4>Worked example</h4>
              <div className="formula-example">
                <div>
                  <span>Set up</span>
                  <p>{spec.example.setup}</p>
                </div>
                <div>
                  <span>Working</span>
                  <p>{spec.example.work}</p>
                </div>
                <div className="formula-example-result">
                  <span>Result</span>
                  <p>{spec.example.result}</p>
                </div>
              </div>
            </section>
          )}

          {hasCaveats && (
            <section className="formula-section formula-caveats">
              {spec.assumptions.length > 0 && (
                <div>
                  <h4>Assumptions</h4>
                  <ul>
                    {spec.assumptions.map((assumption, index) => (
                      <li key={`${assumption}:${String(index)}`}>{assumption}</li>
                    ))}
                  </ul>
                </div>
              )}
              {spec.commonMistake !== undefined && (
                <div className="formula-mistake">
                  <h4>Common mistake</h4>
                  <p>{spec.commonMistake}</p>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </figure>
  );
}

/**
 * Renders an AI-authored `formula` fence as a teaching card. Invalid JSON/specs
 * and unexpected renderer failures fall back to a calm card with raw source.
 */
export function FormulaExplainer({ code, className }: FormulaExplainerProps): ReactNode {
  const source = useMemo(() => code.trim(), [code]);
  const parsed = useMemo(() => parseFormulaSpec(code), [code]);

  if (!parsed.ok) {
    return <FormulaErrorCard source={source} error={parsed.error} className={className} />;
  }

  return <FormulaCard key={source} source={source} spec={parsed.spec} className={className} />;
}
