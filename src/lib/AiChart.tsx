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
import {
  chartSeriesColor,
  chartToCsv,
  chartTypeLabel,
  formatChartValueWithUnit,
  parseChartSpec,
  type ChartSpec,
} from './chartSpec';
import './aiChart.css';

// Recharts is large (~600 kB). Only download/parse it when a chart fence exists,
// keeping ordinary reading and chat pages light.
const PlotSurface = lazy(() =>
  import('./ChartPlot').then((module) => ({ default: module.PlotSurface })),
);

interface AiChartProps {
  readonly code: string;
  readonly className?: string | undefined;
}

interface ChartCardProps {
  readonly source: string;
  readonly spec: ChartSpec;
  readonly className?: string | undefined;
}

interface ChartErrorCardProps {
  readonly source: string;
  readonly error: string;
  readonly className?: string | undefined;
}

interface ChartRenderBoundaryProps {
  readonly source: string;
  readonly children: ReactNode;
}

interface ChartRenderBoundaryState {
  readonly failed: boolean;
  readonly message: string;
}

const MIN_CHART_WIDTH = 280;
const DEFAULT_CHART_WIDTH = 640;
const MAX_CHART_WIDTH = 1200;

function chartWidthFor(measured: number): number {
  const safe =
    Number.isFinite(measured) && measured > 0 ? Math.round(measured) : DEFAULT_CHART_WIDTH;
  return Math.max(MIN_CHART_WIDTH, Math.min(MAX_CHART_WIDTH, safe));
}

function describeError(cause: unknown): string {
  const raw =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'string'
        ? cause
        : 'The chart could not be drawn.';
  const clean = raw.replace(/\s+/g, ' ').trim() || 'The chart could not be drawn.';
  return clean.length > 200 ? `${clean.slice(0, 197)}...` : clean;
}

async function copyText(text: string): Promise<boolean> {
  if (text === '') return false;
  try {
    if ('clipboard' in navigator) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy copy path.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    // Fallback for older browsers or non-secure contexts without the async Clipboard API.
    const legacyDocument = document as unknown as {
      execCommand?: (commandId: string) => boolean;
    };
    const copied =
      typeof legacyDocument.execCommand === 'function' ? legacyDocument.execCommand('copy') : false;
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

function downloadCsv(spec: ChartSpec): void {
  const csv = chartToCsv(spec);
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'xolio-chart.csv';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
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
    void copyText(source).then((ok) => {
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

function TerminalDots(): ReactNode {
  return (
    <span className="ai-chart-dots" aria-hidden="true">
      <span className="ai-chart-dot" />
      <span className="ai-chart-dot" />
      <span className="ai-chart-dot" />
    </span>
  );
}

function PlotLoading(): ReactNode {
  return (
    <div className="ai-chart-plot-loading" role="status">
      <span className="ai-chart-loading-caret" aria-hidden="true">
        ❯
      </span>
      <span>drawing plot</span>
      <span className="ai-chart-cursor" aria-hidden="true">
        ▌
      </span>
    </div>
  );
}

function ChartErrorCard({ source, error, className }: ChartErrorCardProps): ReactNode {
  const trimmed = source.trim();
  const { copied, copy } = useCopyFeedback(trimmed);
  const classes = ['ai-chart', 'ai-chart-invalid', className ?? ''].filter(Boolean).join(' ');

  return (
    <figure className={classes} data-kind="error" data-phase="error" aria-label="Chart error">
      <div className="ai-chart-bar">
        <TerminalDots />
        <span className="ai-chart-bar-title">
          <span className="ai-chart-prompt">plot</span>
          <span className="ai-chart-sep" aria-hidden="true">
            /
          </span>
          <span className="ai-chart-kind">invalid</span>
        </span>
        <span className="ai-chart-actions">
          <button type="button" className="ai-chart-btn" onClick={copy} disabled={trimmed === ''}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </span>
      </div>
      <div className="ai-chart-error" role="alert">
        <span className="ai-chart-error-tag">chart error</span>
        <span className="ai-chart-error-text">{error}</span>
      </div>
      {trimmed !== '' && (
        <pre className="ai-chart-source">
          <code>{trimmed}</code>
        </pre>
      )}
    </figure>
  );
}

/**
 * Catches unexpected rendering failures inside Recharts (or a lazy chunk load)
 * so one bad AI-generated chart can never take down the answer around it.
 */
export class ChartRenderBoundary extends Component<
  ChartRenderBoundaryProps,
  ChartRenderBoundaryState
> {
  override state: ChartRenderBoundaryState = { failed: false, message: '' };

  static getDerivedStateFromError(error: unknown): ChartRenderBoundaryState {
    return { failed: true, message: describeError(error) };
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return <ChartErrorCard source={this.props.source} error={this.state.message} />;
    }
    return this.props.children;
  }
}

function ChartLegend({ spec }: { readonly spec: ChartSpec }): ReactNode {
  const items =
    spec.type === 'pie'
      ? spec.labels.map((label, index) => ({ name: label, color: chartSeriesColor(index) }))
      : spec.series.map((series, index) => ({ name: series.name, color: chartSeriesColor(index) }));
  return (
    <ul className="ai-chart-legend" aria-label="Legend">
      {items.map((item, index) => (
        <li key={`${item.name}:${String(index)}`} className="ai-chart-legend-item">
          <span
            className="ai-chart-legend-swatch"
            style={{ background: item.color }}
            aria-hidden="true"
          />
          <span>{item.name}</span>
        </li>
      ))}
    </ul>
  );
}

function ChartDataTable({ spec }: { readonly spec: ChartSpec }): ReactNode {
  const firstHeader = spec.type === 'scatter' ? (spec.xLabel ?? 'x') : (spec.xLabel ?? 'Label');
  return (
    <details className="ai-chart-data">
      <summary>View data table</summary>
      <div className="ai-chart-table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{firstHeader}</th>
              {spec.series.map((series) => (
                <th scope="col" key={series.name}>
                  {series.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {spec.labels.map((label, rowIndex) => (
              <tr key={`${label}:${String(rowIndex)}`}>
                <th scope="row">{label}</th>
                {spec.series.map((series) => (
                  <td key={series.name}>
                    {formatChartValueWithUnit(series.values[rowIndex] ?? Number.NaN, spec.unit)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function ChartCard({ source, spec, className }: ChartCardProps): ReactNode {
  const hostRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState(DEFAULT_CHART_WIDTH);
  const [showSource, setShowSource] = useState(false);
  const { copied, copy } = useCopyFeedback(source);

  useEffect(() => {
    if (showSource) return;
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
  }, [showSource]);

  const chartWidth = chartWidthFor(measuredWidth);
  const typeLabel = chartTypeLabel(spec.type);
  const axisParts: string[] = [];
  if (spec.xLabel !== undefined) axisParts.push(`x: ${spec.xLabel}`);
  if (spec.yLabel !== undefined) axisParts.push(`y: ${spec.yLabel}`);
  if (spec.unit !== undefined) axisParts.push(`unit: ${spec.unit}`);
  const classes = ['ai-chart', className ?? ''].filter(Boolean).join(' ');

  const handleCsv = useCallback((): void => {
    try {
      downloadCsv(spec);
    } catch {
      // A blocked or unavailable download must not break the answer.
    }
  }, [spec]);

  return (
    <figure
      className={classes}
      data-kind={spec.type}
      data-phase="ready"
      aria-label={`${spec.title} — ${typeLabel}`}
    >
      <div className="ai-chart-bar">
        <TerminalDots />
        <span className="ai-chart-bar-title">
          <span className="ai-chart-prompt">plot</span>
          <span className="ai-chart-sep" aria-hidden="true">
            /
          </span>
          <span className="ai-chart-kind">{spec.type}</span>
        </span>
        <span className="ai-chart-actions">
          <button
            type="button"
            className="ai-chart-btn"
            aria-pressed={showSource}
            onClick={() => {
              setShowSource((value) => !value);
            }}
          >
            {showSource ? 'Chart' : 'Source'}
          </button>
          <button type="button" className="ai-chart-btn" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" className="ai-chart-btn" onClick={handleCsv}>
            CSV
          </button>
        </span>
      </div>

      {showSource ? (
        <pre className="ai-chart-source">
          <code>{source}</code>
        </pre>
      ) : (
        <>
          <div className="ai-chart-head">
            <div className="ai-chart-title">{spec.title}</div>
            {spec.subtitle !== undefined && <p className="ai-chart-subtitle">{spec.subtitle}</p>}
            {axisParts.length > 0 && <p className="ai-chart-axis-note">{axisParts.join(' · ')}</p>}
            <ChartLegend spec={spec} />
          </div>
          <div className="ai-chart-canvas" ref={hostRef}>
            <div
              className="ai-chart-svg-host"
              role="img"
              aria-label={`${typeLabel}: ${spec.title}. Exact values are available in the data table below.`}
            >
              <Suspense fallback={<PlotLoading />}>
                <PlotSurface spec={spec} width={chartWidth} />
              </Suspense>
            </div>
          </div>
          <ChartDataTable spec={spec} />
        </>
      )}
    </figure>
  );
}

/**
 * Renders an AI-authored ```` ```chart ```` JSON fence as a theme-aware plot.
 * Invalid JSON/specs and unexpected renderer failures fall back to a calm card
 * with the original source, never throwing into the surrounding answer.
 */
export function AiChart({ code, className }: AiChartProps): ReactNode {
  const source = useMemo(() => code.trim(), [code]);
  const parsed = useMemo(() => parseChartSpec(code), [code]);

  if (!parsed.ok) {
    return <ChartErrorCard source={source} error={parsed.error} className={className} />;
  }

  return (
    <ChartRenderBoundary key={source} source={source}>
      <ChartCard source={source} spec={parsed.spec} className={className} />
    </ChartRenderBoundary>
  );
}
