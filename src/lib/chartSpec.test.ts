import { describe, expect, it } from 'vitest';
import {
  chartToCsv,
  chartTypeLabel,
  MAX_CHART_ABS_VALUE,
  MAX_CHART_LABELS,
  MAX_CHART_SERIES,
  MAX_CHART_SOURCE_CHARS,
  parseChartSpec,
} from './chartSpec';

function spec(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'line',
    title: 'Monthly revenue',
    xLabel: 'Month',
    yLabel: 'Revenue',
    unit: 'USD',
    labels: ['Jan', 'Feb', 'Mar'],
    series: [
      { name: '2025', values: [10, 14, 18] },
      { name: '2026', values: [12, 16, 21] },
    ],
    ...overrides,
  });
}

function expectFailure(source: string, fragment: string): void {
  const result = parseChartSpec(source);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toContain(fragment);
  }
}

describe('parseChartSpec', () => {
  it('parses a valid multi-series chart spec', () => {
    const result = parseChartSpec(spec());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec).toEqual({
      type: 'line',
      title: 'Monthly revenue',
      xLabel: 'Month',
      yLabel: 'Revenue',
      unit: 'USD',
      labels: ['Jan', 'Feb', 'Mar'],
      series: [
        { name: '2025', values: [10, 14, 18] },
        { name: '2026', values: [12, 16, 21] },
      ],
      stacked: false,
    });
  });

  it.each(['line', 'bar', 'area', 'pie', 'scatter', 'radar'] as const)(
    'accepts the %s chart family with valid data',
    (type) => {
      const labels =
        type === 'scatter'
          ? ['1', '2', '3']
          : type === 'radar'
            ? ['Speed', 'Range', 'Cost']
            : ['A', 'B', 'C'];
      const series =
        type === 'pie'
          ? [{ name: 'Share', values: [40, 35, 25] }]
          : [
              { name: 'One', values: [1, 2, 3] },
              { name: 'Two', values: [3, 2, 1] },
            ];
      const result = parseChartSpec(spec({ type, labels, series }));
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.spec.type).toBe(type);
        expect(result.spec.stacked).toBe(false);
      }
    },
  );

  it('normalizes optional fields, numeric labels, extra keys, and stacked charts', () => {
    const result = parseChartSpec(
      JSON.stringify({
        type: 'bar',
        title: '  ',
        subtitle: '',
        labels: [2024, '2025'],
        series: [{ name: ' Sales ', values: [0, 3.5], color: 'ignored' }],
        stacked: true,
        note: 'extra metadata is ignored',
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.title).toBe('Untitled chart');
    expect(result.spec.subtitle).toBeUndefined();
    expect(result.spec.xLabel).toBeUndefined();
    expect(result.spec.yLabel).toBeUndefined();
    expect(result.spec.unit).toBeUndefined();
    expect(result.spec.labels).toEqual(['2024', '2025']);
    expect(result.spec.series).toEqual([{ name: 'Sales', values: [0, 3.5] }]);
    expect(result.spec.stacked).toBe(true);
  });

  it('does not mark line or pie charts as stacked', () => {
    const line = parseChartSpec(spec({ stacked: true }));
    expect(line.ok && line.spec.stacked).toBe(false);
    const pie = parseChartSpec(
      spec({
        type: 'pie',
        stacked: true,
        series: [{ name: 'Share', values: [1, 2, 3] }],
      }),
    );
    expect(pie.ok && pie.spec.stacked).toBe(false);
  });

  it('never throws on empty, oversized, malformed, or non-object input', () => {
    expectFailure('   ', 'empty');
    expectFailure('x'.repeat(MAX_CHART_SOURCE_CHARS + 1), 'too large');
    expectFailure('{not json', 'Invalid chart JSON');
    expectFailure('', 'empty');
    expectFailure('[1,2,3]', 'chart');
    expectFailure('null', 'chart');
    expectFailure('"just a string"', 'chart');
  });

  it('rejects unknown chart types', () => {
    expectFailure(spec({ type: '3d-pie' }), 'Type must be one of');
  });

  it('requires finite numeric values instead of quoted numbers or booleans', () => {
    expectFailure(spec({ series: [{ name: 'One', values: ['10', 2, 3] }] }), 'series.0.values.0');
    expectFailure(spec({ series: [{ name: 'One', values: [true, 2, 3] }] }), 'series.0.values.0');
    expectFailure(spec({ series: [{ name: 'One', values: [1, 2, null] }] }), 'series.0.values.2');
    expectFailure(
      spec({ series: [{ name: 'One', values: [1, 2, MAX_CHART_ABS_VALUE * 10] }] }),
      'too large',
    );
  });

  it('rejects mismatched value counts and duplicate or empty series names', () => {
    expectFailure(
      spec({ series: [{ name: 'One', values: [1, 2] }] }),
      'Expected 3 values to match labels, received 2',
    );
    expectFailure(
      spec({
        series: [
          { name: 'Same', values: [1, 2, 3] },
          { name: 'Same', values: [4, 5, 6] },
        ],
      }),
      'duplicated',
    );
    expectFailure(spec({ series: [{ name: '   ', values: [1, 2, 3] }] }), 'Series names');
    expectFailure(spec({ series: [] }), 'series');
  });

  it('enforces label, series, and point limits', () => {
    expectFailure(spec({ labels: [] }), 'labels');
    expectFailure(spec({ labels: ['', 'B', 'C'] }), 'labels.0');
    expectFailure(spec({ labels: ['A'.repeat(81), 'B', 'C'] }), 'labels.0');
    expectFailure(
      spec({
        labels: Array.from({ length: MAX_CHART_LABELS + 1 }, (_, index) => `P${index}`),
      }),
      'at most 40',
    );
    expectFailure(
      spec({
        series: Array.from({ length: MAX_CHART_SERIES + 1 }, (_, index) => ({
          name: `S${index}`,
          values: [1, 2, 3],
        })),
      }),
      'at most 8',
    );
  });

  it('enforces chart-family-specific safety rules', () => {
    expectFailure(
      spec({
        type: 'pie',
        series: [
          { name: 'One', values: [1, 2, 3] },
          { name: 'Two', values: [1, 2, 3] },
        ],
      }),
      'exactly one',
    );
    expectFailure(spec({ type: 'pie', series: [{ name: 'One', values: [1, -2, 3] }] }), 'negative');
    expectFailure(
      spec({ type: 'pie', series: [{ name: 'One', values: [0, 0, 0] }] }),
      'greater than zero',
    );
    expectFailure(spec({ type: 'scatter', labels: ['1', 'two', '3'] }), 'labels.1');
    expectFailure(
      spec({
        type: 'radar',
        labels: ['Speed', 'Range'],
        series: [{ name: 'One', values: [1, 2] }],
      }),
      'at least three',
    );
  });
});

describe('chartToCsv', () => {
  it('exports headers and rows with safe quoting', () => {
    const result = parseChartSpec(
      spec({
        xLabel: 'Quarter',
        labels: ['Q1, "main"', 'Q2', 'Q3'],
        series: [
          { name: 'Revenue', values: [10, 12.5, -3] },
          { name: 'Cost', values: [5, 6, 7] },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(chartToCsv(result.spec)).toBe(
      ['Quarter,Revenue,Cost', '"Q1, ""main""",10,5', 'Q2,12.5,6', 'Q3,-3,7'].join('\r\n'),
    );
  });

  it('neutralizes spreadsheet formulas in AI-authored text cells but not numeric values', () => {
    const result = parseChartSpec(
      spec({
        xLabel: '=CMD()',
        labels: ['=SUM(A1:A2)', '+1', '@cmd', '-2'],
        series: [
          { name: '=HYPERLINK()', values: [1, -2, 3, 4] },
          { name: '@Series', values: [5, 6, 7, 8] },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const csv = chartToCsv(result.spec);
    expect(csv.split('\r\n')[0]).toBe("'=CMD(),'=HYPERLINK(),'@Series");
    expect(csv.split('\r\n')[1]).toBe("'=SUM(A1:A2),1,5");
    expect(csv.split('\r\n')[2]).toBe("'+1,-2,6");
    expect(csv.split('\r\n')[3]).toBe("'@cmd,3,7");
    expect(csv.split('\r\n')[4]).toBe("'-2,4,8");
  });
});

describe('chartTypeLabel', () => {
  it('returns readable labels for every chart family', () => {
    expect(chartTypeLabel('line')).toBe('Line chart');
    expect(chartTypeLabel('scatter')).toBe('Scatter plot');
    expect(chartTypeLabel('radar')).toBe('Radar chart');
  });
});
