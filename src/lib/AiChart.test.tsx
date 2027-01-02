import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarkdownText } from '../components/MarkdownText';
import { AiChart, ChartRenderBoundary } from './AiChart';

// The first plot test pays the one-time lazy-load/transform cost for Recharts.
configure({ asyncUtilTimeout: 5000 });

interface ChartFixture {
  readonly type: string;
  readonly title?: string;
  readonly labels: readonly string[];
  readonly series: readonly { readonly name: string; readonly values: readonly number[] }[];
  readonly [key: string]: unknown;
}

function chartJson(overrides: Partial<ChartFixture> = {}): string {
  return JSON.stringify({
    type: 'line',
    title: 'Monthly revenue',
    subtitle: 'USD thousands',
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

function chartFence(json: string, before = 'Before', after = 'After'): string {
  return [before, '', '```chart', json, '```', '', after].join('\n');
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
});

describe('AiChart rendering', () => {
  it('renders a valid Markdown chart fence as a themed plot card, not a code block', async () => {
    const { container } = render(
      <MarkdownText
        text={chartFence(chartJson(), 'Revenue grew steadily.', 'Source: annual report.')}
      />,
    );

    const figure = container.querySelector<HTMLElement>('.ai-chart');
    expect(figure?.dataset['kind']).toBe('line');
    expect(figure?.dataset['phase']).toBe('ready');
    expect(container.textContent).toContain('Revenue grew steadily.');
    expect(container.textContent).toContain('Source: annual report.');
    expect(figure?.textContent).toContain('plot');
    expect(figure?.textContent).toContain('line');
    expect(figure?.querySelector('.ai-chart-title')?.textContent).toBe('Monthly revenue');
    expect(figure?.querySelector('.ai-chart-subtitle')?.textContent).toBe('USD thousands');
    expect(figure?.querySelector('.ai-chart-axis-note')?.textContent).toContain('x: Month');
    expect(figure?.querySelector('.ai-chart-axis-note')?.textContent).toContain('unit: USD');
    expect(container.querySelector('pre code.language-chart')).toBeNull();
    expect(
      await screen.findByRole('img', { name: /Line chart: Monthly revenue/ }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(container.querySelector('.recharts-surface')).not.toBeNull();
    });
    expect(container.querySelector('.recharts-line-curve')).not.toBeNull();
    expect(container.querySelectorAll('.recharts-line-curve')).toHaveLength(2);

    const legend = screen.getByRole('list', { name: 'Legend' });
    expect(legend.textContent).toContain('2025');
    expect(legend.textContent).toContain('2026');

    const table = screen.getByRole('table');
    expect(table.textContent).toContain('Month');
    expect(table.textContent).toContain('Jan');
    expect(table.textContent).toContain('18');
    expect(table.textContent).toContain('21');
  });

  it.each([
    { type: 'line', selector: '.recharts-line-curve', labels: ['A', 'B', 'C'] },
    { type: 'bar', selector: '.recharts-bar-rectangle', labels: ['A', 'B', 'C'] },
    { type: 'area', selector: '.recharts-area-area', labels: ['A', 'B', 'C'] },
    { type: 'pie', selector: '.recharts-pie-sector', labels: ['A', 'B', 'C'] },
    { type: 'scatter', selector: '.recharts-scatter-symbol', labels: ['1', '2', '3'] },
    { type: 'radar', selector: '.recharts-radar-polygon', labels: ['A', 'B', 'C'] },
  ])('draws a $type chart', async ({ type, selector, labels }) => {
    const json = chartJson({
      type,
      labels,
      series:
        type === 'pie'
          ? [{ name: 'Share', values: [40, 35, 25] }]
          : [{ name: 'Series A', values: [1, 2, 3] }],
    });
    const { container } = render(<AiChart code={json} />);
    await waitFor(() => {
      expect(container.querySelector('.recharts-surface')).not.toBeNull();
      expect(container.querySelector(selector)).not.toBeNull();
    });
    expect(container.querySelector<HTMLElement>('.ai-chart')?.dataset['phase']).toBe('ready');
    expect(container.querySelector('.recharts-wrapper')?.innerHTML).not.toContain('NaN');
    if (type === 'pie') {
      expect(container.querySelectorAll('.recharts-pie-sector')).toHaveLength(3);
      expect(container.querySelector('.ai-chart-pie-total')?.textContent).toBe('100');
    }
    if (type === 'scatter') {
      expect(container.querySelectorAll('.recharts-scatter-symbol')).toHaveLength(3);
    }
  });

  it('leaves ordinary JSON and code fences untouched', () => {
    const source = [
      '```json',
      '{"type":"bar","title":"Not a chart fence"}',
      '```',
      '',
      '```ts',
      'const plot = 1;',
      '```',
    ].join('\n');
    const { container } = render(<MarkdownText text={source} />);
    expect(container.querySelector('.ai-chart')).toBeNull();
    expect(container.querySelector('pre code.language-json')?.textContent).toContain(
      '"type":"bar"',
    );
    expect(container.querySelector('pre code.language-ts')?.textContent).toContain(
      'const plot = 1;',
    );
  });

  it('escapes AI-authored HTML instead of executing it', async () => {
    const title = '<img src=x onerror=alert(1)>';
    const seriesName = '<script>alert(1)</script>';
    const json = chartJson({
      title,
      labels: ['<b>A</b>', 'B', 'C'],
      series: [{ name: seriesName, values: [1, 2, 3] }],
    });
    const { container } = render(<AiChart code={json} />);
    await waitFor(() => {
      expect(container.querySelector('.recharts-surface')).not.toBeNull();
    });
    expect(container.querySelector('.ai-chart-title')?.textContent).toBe(title);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByRole('list', { name: 'Legend' }).textContent).toContain(seriesName);
  });
});

describe('AiChart error safety', () => {
  it('shows a calm error card with the raw source for malformed JSON without breaking surrounding text', () => {
    const broken = '{"type":"line", "labels": ["A",';
    const { container } = render(
      <MarkdownText text={chartFence(broken, 'Before the chart', 'After the chart')} />,
    );

    expect(container.textContent).toContain('Before the chart');
    expect(container.textContent).toContain('After the chart');
    const figure = container.querySelector<HTMLElement>('.ai-chart-invalid');
    expect(figure?.dataset['phase']).toBe('error');
    expect(figure?.querySelector('.ai-chart-kind')?.textContent).toBe('invalid');
    expect(screen.getByRole('alert').textContent).toContain('Invalid chart JSON');
    expect(figure?.querySelector('.ai-chart-source')?.textContent).toBe(broken);
    expect(container.querySelector('.recharts-surface')).toBeNull();
  });

  it('shows the validation path for an invalid schema instead of crashing', () => {
    const json = chartJson({
      series: [{ name: 'Revenue', values: [10, 'oops', 30] as unknown as number[] }],
    });
    const { container } = render(<AiChart code={json} />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('series.0.values.1');
    expect(alert.textContent).toContain('Values must be numbers');
    expect(container.querySelector('.ai-chart-source')?.textContent).toBe(
      JSON.stringify(JSON.parse(json)),
    );
    expect(container.querySelector('.recharts-surface')).toBeNull();
  });

  it('shows an error card for an empty chart block and disables Copy', () => {
    const { container } = render(<MarkdownText text={'```chart\n\n```'} />);
    expect(screen.getByRole('alert').textContent).toContain('empty');
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled();
    expect(container.querySelector('.ai-chart-source')).toBeNull();
  });

  it('catches unexpected renderer exceptions in the boundary and falls back to raw source', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function ExplodingPlot(): never {
      throw new Error('Recharts exploded while drawing');
    }
    const source = chartJson();
    const { container } = render(
      <ChartRenderBoundary source={source}>
        <ExplodingPlot />
      </ChartRenderBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Recharts exploded while drawing');
    expect(container.querySelector<HTMLElement>('.ai-chart-invalid')?.dataset['phase']).toBe(
      'error',
    );
    expect(container.querySelector('.ai-chart-source')?.textContent).toBe(source);
  });
});

describe('AiChart controls', () => {
  it('toggles between the rendered plot and its JSON source and copies the source', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const json = chartJson();
    const { container } = render(<AiChart code={json} />);
    await waitFor(() => {
      expect(container.querySelector('.recharts-surface')).not.toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(container.querySelector('.recharts-surface')).toBeNull();
    expect(container.querySelector('.ai-chart-source')?.textContent).toBe(json);
    expect(screen.getByRole('button', { name: 'Chart' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
    await waitFor(() => {
      expect(container.querySelector('.recharts-surface')).not.toBeNull();
    });
    expect(container.querySelector('.ai-chart-source')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(json);
    });
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('copies the raw source from an invalid chart card', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const broken = '{"type":"unknown"}';
    render(<AiChart code={broken} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(broken);
    });
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('downloads the plotted rows as CSV without throwing', async () => {
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:xolio-chart');
    const revokeObjectURL = vi.fn<(url: string) => void>();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const { container } = render(<AiChart code={chartJson()} />);
    await waitFor(() => {
      expect(container.querySelector('.recharts-surface')).not.toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: 'CSV' }));
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:xolio-chart');
  });

  it('does not throw if CSV download is blocked by the browser', async () => {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => {
        throw new Error('blocked');
      },
    });
    const { container } = render(<AiChart code={chartJson()} />);
    await waitFor(() => {
      expect(container.querySelector('.recharts-surface')).not.toBeNull();
    });
    expect(() => {
      fireEvent.click(screen.getByRole('button', { name: 'CSV' }));
    }).not.toThrow();
    expect(container.querySelector('.ai-chart')?.getAttribute('data-phase')).toBe('ready');
  });
});
