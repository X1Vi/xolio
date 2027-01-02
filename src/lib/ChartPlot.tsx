import type { ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  chartSeriesColor,
  chartSeriesKey,
  formatChartValue,
  formatChartValueWithUnit,
  type ChartSpec,
} from './chartSpec';

interface PlotSurfaceProps {
  readonly spec: ChartSpec;
  readonly width: number;
}

interface ChartTooltipProps {
  readonly active?: boolean;
  readonly payload?: readonly { readonly payload?: unknown }[];
  readonly spec: ChartSpec;
}

type ChartRow = Record<string, string | number>;

const CHART_HEIGHT = 300;
const BAR_RADIUS: [number, number, number, number] = [4, 4, 0, 0];
const STACKED_RADIUS: [number, number, number, number] = [0, 0, 0, 0];
const COMPACT_FORMAT = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 2,
});

function formatAxisTick(value: unknown): string {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  const magnitude = Math.abs(numeric);
  if (magnitude >= 1_000_000_000) {
    return numeric.toExponential(1).replace('e+', 'e').replace('.0e', 'e');
  }
  if (magnitude >= 10_000) return COMPACT_FORMAT.format(numeric);
  if (magnitude > 0 && magnitude < 0.001) {
    return numeric.toExponential(1);
  }
  return formatChartValue(numeric);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function buildRows(spec: ChartSpec): ChartRow[] {
  return spec.labels.map((label, rowIndex) => {
    const row: ChartRow = {
      [spec.type === 'scatter' ? 'x' : 'label']: spec.type === 'scatter' ? Number(label) : label,
    };
    spec.series.forEach((series, seriesIndex) => {
      row[chartSeriesKey(seriesIndex)] = series.values[rowIndex] ?? 0;
    });
    return row;
  });
}

function ChartTooltip({ active, payload, spec }: ChartTooltipProps): ReactNode {
  if (active !== true || payload === undefined || payload.length === 0) return null;
  const row = asRecord(payload[0]?.payload);
  if (row === null) return null;

  if (spec.type === 'pie') {
    const series = spec.series[0];
    if (series === undefined) return null;
    const label = typeof row['label'] === 'string' ? row['label'] : 'Value';
    const rawValue = row['value'];
    const value = typeof rawValue === 'number' ? rawValue : Number(rawValue);
    const swatch = typeof row['fill'] === 'string' ? row['fill'] : chartSeriesColor(0);
    return (
      <div className="ai-chart-tooltip" aria-hidden="true">
        <div className="ai-chart-tooltip-label">{label}</div>
        <div className="ai-chart-tooltip-row">
          <span className="ai-chart-tooltip-swatch" style={{ background: swatch }} />
          <span className="ai-chart-tooltip-name">{series.name}</span>
          <span className="ai-chart-tooltip-value">
            {formatChartValueWithUnit(value, spec.unit)}
          </span>
        </div>
      </div>
    );
  }

  const rawHeader = spec.type === 'scatter' ? row['x'] : row['label'];
  const header =
    spec.type === 'scatter'
      ? `${spec.xLabel ?? 'x'}: ${formatChartValue(Number(rawHeader))}`
      : typeof rawHeader === 'string'
        ? rawHeader
        : '';

  return (
    <div className="ai-chart-tooltip" aria-hidden="true">
      <div className="ai-chart-tooltip-label">{header}</div>
      {spec.series.map((series, index) => {
        const raw = row[chartSeriesKey(index)];
        const value = typeof raw === 'number' ? raw : Number(raw);
        return (
          <div className="ai-chart-tooltip-row" key={`${series.name}:${String(index)}`}>
            <span
              className="ai-chart-tooltip-swatch"
              style={{ background: chartSeriesColor(index) }}
            />
            <span className="ai-chart-tooltip-name">{series.name}</span>
            <span className="ai-chart-tooltip-value">
              {formatChartValueWithUnit(value, spec.unit)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function categoryXAxis() {
  return (
    <XAxis
      dataKey="label"
      tick={{ fill: 'var(--chart-muted)', fontSize: 11 }}
      tickLine={false}
      axisLine={{ stroke: 'var(--chart-border)' }}
      tickMargin={8}
      interval="preserveStartEnd"
      minTickGap={16}
    />
  );
}

function numericYAxis() {
  return (
    <YAxis
      tickFormatter={formatAxisTick}
      tick={{ fill: 'var(--chart-muted)', fontSize: 11 }}
      tickLine={false}
      axisLine={false}
      tickMargin={6}
      width={54}
    />
  );
}

/** Recharts-backed plot surface, loaded lazily only when a chart fence exists. */
export function PlotSurface({ spec, width }: PlotSurfaceProps): ReactNode {
  const rows = buildRows(spec);
  const tooltip = (
    <Tooltip
      content={<ChartTooltip spec={spec} />}
      wrapperStyle={{ outline: 'none', zIndex: 2 }}
      isAnimationActive={false}
    />
  );

  switch (spec.type) {
    case 'line':
      return (
        <LineChart
          width={width}
          height={CHART_HEIGHT}
          data={rows}
          margin={{ top: 8, right: 14, bottom: 4, left: 0 }}
        >
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 4" vertical={false} />
          {categoryXAxis()}
          {numericYAxis()}
          {tooltip}
          {spec.series.map((series, index) => (
            <Line
              key={series.name}
              type="monotone"
              dataKey={chartSeriesKey(index)}
              name={series.name}
              stroke={chartSeriesColor(index)}
              strokeWidth={2.3}
              strokeLinecap="round"
              dot={
                spec.labels.length <= 16
                  ? { r: 2.6, strokeWidth: 0, fill: chartSeriesColor(index) }
                  : false
              }
              activeDot={{ r: 4.2, strokeWidth: 0, fill: chartSeriesColor(index) }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      );

    case 'bar': {
      const stackProps = spec.stacked ? { stackId: 'stack' } : {};
      return (
        <BarChart
          width={width}
          height={CHART_HEIGHT}
          data={rows}
          margin={{ top: 8, right: 14, bottom: 4, left: 0 }}
          barGap={4}
          barCategoryGap={spec.labels.length > 14 ? '12%' : '22%'}
        >
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 4" vertical={false} />
          {categoryXAxis()}
          {numericYAxis()}
          <Tooltip
            content={<ChartTooltip spec={spec} />}
            wrapperStyle={{ outline: 'none', zIndex: 2 }}
            cursor={{ fill: 'var(--chart-cursor)' }}
            isAnimationActive={false}
          />
          {spec.series.map((series, index) => (
            <Bar
              key={series.name}
              dataKey={chartSeriesKey(index)}
              name={series.name}
              fill={chartSeriesColor(index)}
              radius={spec.stacked ? STACKED_RADIUS : BAR_RADIUS}
              maxBarSize={44}
              isAnimationActive={false}
              {...stackProps}
            />
          ))}
        </BarChart>
      );
    }

    case 'area': {
      const stackProps = spec.stacked ? { stackId: 'stack' } : {};
      return (
        <AreaChart
          width={width}
          height={CHART_HEIGHT}
          data={rows}
          margin={{ top: 8, right: 14, bottom: 4, left: 0 }}
        >
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 4" vertical={false} />
          {categoryXAxis()}
          {numericYAxis()}
          {tooltip}
          {spec.series.map((series, index) => (
            <Area
              key={series.name}
              type="monotone"
              dataKey={chartSeriesKey(index)}
              name={series.name}
              stroke={chartSeriesColor(index)}
              strokeWidth={2.1}
              fill={chartSeriesColor(index)}
              fillOpacity={spec.stacked ? 0.42 : 0.18}
              dot={
                spec.labels.length <= 12
                  ? { r: 2, strokeWidth: 0, fill: chartSeriesColor(index) }
                  : false
              }
              activeDot={{ r: 4, strokeWidth: 0, fill: chartSeriesColor(index) }}
              isAnimationActive={false}
              {...stackProps}
            />
          ))}
        </AreaChart>
      );
    }

    case 'pie': {
      const series = spec.series[0];
      const total = series?.values.reduce((sum, value) => sum + value, 0) ?? 0;
      const pieData = spec.labels.map((label, index) => ({
        label,
        value: series?.values[index] ?? 0,
        fill: chartSeriesColor(index),
      }));
      return (
        <PieChart
          width={width}
          height={CHART_HEIGHT}
          margin={{ top: 2, right: 12, bottom: 2, left: 12 }}
        >
          <Tooltip
            content={<ChartTooltip spec={spec} />}
            wrapperStyle={{ outline: 'none', zIndex: 2 }}
            isAnimationActive={false}
          />
          <Pie
            data={pieData}
            dataKey="value"
            nameKey="label"
            cx="50%"
            cy="50%"
            innerRadius="46%"
            outerRadius="78%"
            paddingAngle={spec.labels.length > 1 ? 1.5 : 0}
            stroke="var(--chart-panel)"
            strokeWidth={1}
            isAnimationActive={false}
          >
            {pieData.map((entry, index) => (
              <Cell key={`${entry.label}:${String(index)}`} fill={entry.fill} />
            ))}
          </Pie>
          <text
            x="50%"
            y="48%"
            textAnchor="middle"
            dominantBaseline="central"
            fill="var(--chart-text)"
            fontSize="16"
            fontWeight="700"
            className="ai-chart-pie-total"
          >
            {total > 0 ? formatAxisTick(total) : ''}
          </text>
          <text
            x="50%"
            y="58%"
            textAnchor="middle"
            dominantBaseline="central"
            fill="var(--chart-muted)"
            fontSize="10"
            letterSpacing="0.06em"
          >
            TOTAL
          </text>
        </PieChart>
      );
    }

    case 'scatter':
      return (
        <ScatterChart
          width={width}
          height={CHART_HEIGHT}
          data={rows}
          margin={{ top: 8, right: 14, bottom: 4, left: 0 }}
        >
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 4" vertical={false} />
          <XAxis
            type="number"
            dataKey="x"
            name={spec.xLabel ?? 'x'}
            domain={['auto', 'auto']}
            tickFormatter={formatAxisTick}
            tick={{ fill: 'var(--chart-muted)', fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: 'var(--chart-border)' }}
            tickMargin={8}
          />
          {numericYAxis()}
          <Tooltip
            content={<ChartTooltip spec={spec} />}
            wrapperStyle={{ outline: 'none', zIndex: 2 }}
            cursor={{ strokeDasharray: '3 3', stroke: 'var(--chart-border)' }}
            isAnimationActive={false}
          />
          {spec.series.map((series, index) => (
            <Scatter
              key={series.name}
              dataKey={chartSeriesKey(index)}
              name={series.name}
              fill={chartSeriesColor(index)}
              stroke={chartSeriesColor(index)}
              fillOpacity={0.82}
              isAnimationActive={false}
            />
          ))}
        </ScatterChart>
      );

    case 'radar':
      return (
        <RadarChart
          width={width}
          height={CHART_HEIGHT}
          data={rows}
          cx="50%"
          cy="50%"
          outerRadius="72%"
        >
          <PolarGrid stroke="var(--chart-grid)" />
          <PolarAngleAxis dataKey="label" tick={{ fill: 'var(--chart-muted)', fontSize: 11 }} />
          <PolarRadiusAxis
            tick={{ fill: 'var(--chart-muted)', fontSize: 10 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={formatAxisTick}
          />
          {tooltip}
          {spec.series.map((series, index) => (
            <Radar
              key={series.name}
              dataKey={chartSeriesKey(index)}
              name={series.name}
              stroke={chartSeriesColor(index)}
              strokeWidth={2}
              fill={chartSeriesColor(index)}
              fillOpacity={0.2}
              isAnimationActive={false}
            />
          ))}
        </RadarChart>
      );
  }
}
