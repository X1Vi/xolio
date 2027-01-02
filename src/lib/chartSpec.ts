import { z } from 'zod';

/** Chart families supported by the AI plot card. */
export const CHART_TYPES = ['line', 'bar', 'area', 'pie', 'scatter', 'radar'] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export const MAX_CHART_SOURCE_CHARS = 30_000;
export const MAX_CHART_LABELS = 40;
export const MAX_CHART_SERIES = 8;
export const MAX_CHART_LABEL_CHARS = 80;
export const MAX_CHART_NAME_CHARS = 60;
export const MAX_CHART_ABS_VALUE = 1_000_000_000_000_000;

/** Fixed categorical palette chosen for contrast on both light and dark cards. */
export const CHART_SERIES_COLORS: readonly string[] = [
  '#6366f1',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#a855f7',
  '#ec4899',
  '#14b8a6',
];

const CHART_NUMBER_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });

export function chartSeriesColor(index: number): string {
  const palette = CHART_SERIES_COLORS;
  return palette[index % palette.length] ?? '#6366f1';
}

/** Internal data key; series names from AI output are never used as object keys. */
export function chartSeriesKey(index: number): string {
  return `series_${String(index)}`;
}

export function formatChartValue(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return CHART_NUMBER_FORMAT.format(value);
}

export function formatChartValueWithUnit(value: number, unit: string | undefined): string {
  const formatted = formatChartValue(value);
  if (unit === undefined) return formatted;
  if (unit === '%' || unit === '‰') return `${formatted}${unit}`;
  if (unit === '$' || unit === '€' || unit === '£' || unit === '¥') return `${unit}${formatted}`;
  return `${formatted} ${unit}`;
}

export interface ChartSeries {
  readonly name: string;
  readonly values: readonly number[];
}

export interface ChartSpec {
  readonly type: ChartType;
  readonly title: string;
  readonly subtitle?: string;
  readonly xLabel?: string;
  readonly yLabel?: string;
  readonly unit?: string;
  readonly labels: readonly string[];
  readonly series: readonly ChartSeries[];
  readonly stacked: boolean;
}

export type ChartParseResult =
  | { readonly ok: true; readonly spec: ChartSpec }
  | { readonly ok: false; readonly error: string };

const labelSchema = z.union([
  z
    .string()
    .trim()
    .min(1, 'Labels must not be empty.')
    .max(MAX_CHART_LABEL_CHARS, `Labels must be at most ${MAX_CHART_LABEL_CHARS} characters.`),
  z.number().transform((value) => String(value)),
]);

const optionalTextSchema = z
  .string()
  .trim()
  .max(160, 'Text fields must be at most 160 characters.')
  .optional();

const seriesSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Series names must not be empty.')
    .max(MAX_CHART_NAME_CHARS, `Series names must be at most ${MAX_CHART_NAME_CHARS} characters.`),
  values: z
    .array(
      z
        .number({ error: 'Values must be numbers, not strings or other types.' })
        .min(-MAX_CHART_ABS_VALUE, 'Values are too large to plot safely.')
        .max(MAX_CHART_ABS_VALUE, 'Values are too large to plot safely.'),
    )
    .min(1, 'Each series needs at least one value.')
    .max(MAX_CHART_LABELS, `Each series may contain at most ${MAX_CHART_LABELS} values.`),
});

const chartSpecSchema = z
  .object({
    type: z.enum(CHART_TYPES, {
      error: `Type must be one of: ${CHART_TYPES.join(', ')}.`,
    }),
    title: optionalTextSchema,
    subtitle: optionalTextSchema,
    xLabel: optionalTextSchema,
    yLabel: optionalTextSchema,
    unit: z.string().trim().max(24, 'Unit must be at most 24 characters.').optional(),
    labels: z
      .array(labelSchema)
      .min(1, 'Add at least one label.')
      .max(MAX_CHART_LABELS, `Charts may contain at most ${MAX_CHART_LABELS} data points.`),
    series: z
      .array(seriesSchema)
      .min(1, 'Add at least one data series.')
      .max(MAX_CHART_SERIES, `Charts may contain at most ${MAX_CHART_SERIES} series.`),
    stacked: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    const seenNames = new Set<string>();
    value.series.forEach((series, index) => {
      if (seenNames.has(series.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['series', index, 'name'],
          message: `Series name “${series.name}” is duplicated.`,
        });
      }
      seenNames.add(series.name);

      if (series.values.length !== value.labels.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['series', index, 'values'],
          message: `Expected ${String(value.labels.length)} values to match labels, received ${String(series.values.length)}.`,
        });
      }
    });

    if (value.type === 'pie') {
      if (value.series.length !== 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['series'],
          message: 'Pie charts accept exactly one data series.',
        });
      }
      const values = value.series[0]?.values ?? [];
      if (values.some((entry) => entry < 0)) {
        ctx.addIssue({
          code: 'custom',
          path: ['series', 0, 'values'],
          message: 'Pie charts cannot show negative values.',
        });
      }
      if (values.length > 0 && values.every((entry) => entry === 0)) {
        ctx.addIssue({
          code: 'custom',
          path: ['series', 0, 'values'],
          message: 'Pie charts need at least one value greater than zero.',
        });
      }
    }

    if (value.type === 'scatter') {
      value.labels.forEach((label, index) => {
        if (!Number.isFinite(Number(label))) {
          ctx.addIssue({
            code: 'custom',
            path: ['labels', index],
            message: 'Scatter chart labels must be numeric X values.',
          });
        }
      });
    }

    if (value.type === 'radar' && value.labels.length < 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['labels'],
        message: 'Radar charts need at least three axes.',
      });
    }
  });

function compactError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return 'The chart specification is invalid.';
  const path = issue.path.length > 0 ? issue.path.join('.') : 'chart';
  const message = `${path}: ${issue.message}`;
  return message.length > 240 ? `${message.slice(0, 237)}...` : message;
}

function boundedError(message: string): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  return clean.length > 220 ? `${clean.slice(0, 217)}...` : clean;
}

/**
 * Parse and validate an AI-authored chart fence. This never evaluates code and
 * never throws: malformed, oversized, or unsafe output becomes a readable error.
 */
export function parseChartSpec(source: string): ChartParseResult {
  if (typeof source !== 'string') {
    return { ok: false, error: 'Chart source is not text.' };
  }
  const trimmed = source.trim();
  if (trimmed === '') {
    return { ok: false, error: 'This chart block is empty.' };
  }
  if (trimmed.length > MAX_CHART_SOURCE_CHARS) {
    return {
      ok: false,
      error: `Chart block is too large (limit ${MAX_CHART_SOURCE_CHARS.toLocaleString('en-US')} characters).`,
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch (cause) {
    const detail = cause instanceof Error ? boundedError(cause.message) : 'Invalid JSON.';
    return { ok: false, error: `Invalid chart JSON: ${detail}` };
  }

  const parsed = chartSpecSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: compactError(parsed.error) };
  }

  const value = parsed.data;
  const title = value.title !== undefined && value.title !== '' ? value.title : 'Untitled chart';
  const subtitle =
    value.subtitle !== undefined && value.subtitle !== '' ? value.subtitle : undefined;
  const xLabel = value.xLabel !== undefined && value.xLabel !== '' ? value.xLabel : undefined;
  const yLabel = value.yLabel !== undefined && value.yLabel !== '' ? value.yLabel : undefined;
  const unit = value.unit !== undefined && value.unit !== '' ? value.unit : undefined;

  return {
    ok: true,
    spec: {
      type: value.type,
      title,
      ...(subtitle !== undefined ? { subtitle } : {}),
      ...(xLabel !== undefined ? { xLabel } : {}),
      ...(yLabel !== undefined ? { yLabel } : {}),
      ...(unit !== undefined ? { unit } : {}),
      labels: value.labels,
      series: value.series.map((series) => ({ name: series.name, values: series.values })),
      stacked: value.type === 'bar' || value.type === 'area' ? value.stacked === true : false,
    },
  };
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Quote text cells and neutralize spreadsheet formulas from untrusted AI labels. */
function csvTextCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return csvCell(safe);
}

/** Export the chart's underlying rows as CSV safe for spreadsheet apps. */
export function chartToCsv(spec: ChartSpec): string {
  const firstHeader = spec.type === 'scatter' ? (spec.xLabel ?? 'x') : (spec.xLabel ?? 'Label');
  const header = [firstHeader, ...spec.series.map((series) => series.name)];
  const rows = spec.labels.map((label, rowIndex) => [
    label,
    ...spec.series.map((series) => String(series.values[rowIndex] ?? '')),
  ]);
  return [
    header.map(csvTextCell).join(','),
    ...rows.map((row) =>
      row.map((cell, index) => (index === 0 ? csvTextCell(cell) : csvCell(cell))).join(','),
    ),
  ].join('\r\n');
}

export function chartTypeLabel(type: ChartType): string {
  switch (type) {
    case 'line':
      return 'Line chart';
    case 'bar':
      return 'Bar chart';
    case 'area':
      return 'Area chart';
    case 'pie':
      return 'Pie chart';
    case 'scatter':
      return 'Scatter plot';
    case 'radar':
      return 'Radar chart';
  }
}
