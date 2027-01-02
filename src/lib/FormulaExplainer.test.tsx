import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarkdownText } from '../components/MarkdownText';
import { FormulaExplainer } from './FormulaExplainer';

configure({ asyncUtilTimeout: 4000 });

type FormulaFixture = Record<string, unknown>;

function formulaSpec(overrides: FormulaFixture = {}): Record<string, unknown> {
  return {
    title: 'Mass–energy equivalence',
    formula: 'E = mc^2',
    plainMeaning: 'Mass and energy are two forms of the same thing.',
    why: 'The speed of light is the same for every observer, so mass and energy are linked.',
    symbols: [
      { tex: 'E', name: 'Energy', meaning: 'Rest energy of the object.', unit: 'J' },
      { tex: 'm', name: 'Mass', meaning: 'Amount of matter.', unit: 'kg' },
      { tex: 'c', name: 'Speed of light', meaning: 'Universal speed limit.', unit: 'm/s' },
    ],
    steps: [
      {
        title: 'Read the whole claim',
        tex: 'E = mc^2',
        detail: 'The equation says that mass itself has an energy value.',
      },
      {
        title: 'See the conversion factor',
        tex: 'c^2 \\approx 9 \\times 10^{16}',
        detail: 'Squaring the speed of light creates a huge conversion factor.',
      },
    ],
    example: {
      setup: 'Take m = 1 kg.',
      work: 'E = 1 × (3 × 10^8)^2',
      result: 'E = 9 × 10^16 J',
    },
    assumptions: ['The object is at rest.'],
    commonMistake: 'Treating c squared as an ordinary speed.',
    explore: {
      xLabel: 'Mass (kg)',
      yLabel: 'Energy released (J)',
      xMin: 0,
      xMax: 5,
      expression: 'fraction * x * 299792458^2',
      variables: [
        {
          key: 'fraction',
          symbol: 'f',
          label: 'Fraction converted',
          value: 1,
          min: 0.1,
          max: 1,
          step: 0.1,
        },
      ],
    },
    ...overrides,
  };
}

function formulaJson(overrides: FormulaFixture = {}): string {
  return JSON.stringify(formulaSpec(overrides));
}

function fence(json: string, before = 'Before', after = 'After'): string {
  return [before, '', '```formula', json, '```', '', after].join('\n');
}

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('FormulaExplainer', () => {
  it('renders a formula fence as a teaching card with KaTeX and all explanation sections', async () => {
    const { container } = render(
      <MarkdownText text={fence(formulaJson(), 'Here is the idea.', 'Source: lecture notes.')} />,
    );

    expect(container.textContent).toContain('Here is the idea.');
    expect(container.textContent).toContain('Source: lecture notes.');
    const card = container.querySelector<HTMLElement>('.formula-card');
    expect(card?.dataset['phase']).toBe('ready');
    expect(card?.querySelector('.formula-title')?.textContent).toBe('Mass–energy equivalence');
    expect(card?.querySelector('.formula-main .katex-display')).not.toBeNull();
    expect(card?.textContent).toContain('Mass and energy are two forms of the same thing.');
    expect(card?.textContent).toContain('Why it is built this way');
    expect(card?.textContent).toContain('The speed of light is the same for every observer');
    expect(card?.textContent).toContain('What each symbol means');
    expect(card?.textContent).toContain('Universal speed limit.');
    expect(card?.querySelectorAll('.formula-step')).toHaveLength(2);
    expect(card?.querySelector('.formula-step-tex .katex')).not.toBeNull();
    expect(card?.textContent).toContain('How it works, step by step');
    expect(card?.textContent).toContain('Worked example');
    expect(card?.textContent).toContain('E = 9 × 10^16 J');
    expect(card?.textContent).toContain('Assumptions');
    expect(card?.textContent).toContain('The object is at rest.');
    expect(card?.textContent).toContain('Common mistake');
    expect(card?.textContent).toContain('Treating c squared as an ordinary speed.');
    expect(container.querySelector('pre code.language-formula')).toBeNull();

    expect(await screen.findByRole('img', { name: /Graph of Energy released/ })).toBeInTheDocument();
    await waitFor(() => {
      expect(container.querySelector('.formula-plot-host .recharts-line-curve')).not.toBeNull();
    });
    expect(container.querySelector('.recharts-wrapper')?.innerHTML).not.toContain('NaN');
  });

  it('leaves ordinary JSON and code fences alone', () => {
    const source = [
      '```json',
      '{"title":"Not a formula fence"}',
      '```',
      '',
      '```ts',
      'const equation = 1;',
      '```',
    ].join('\n');
    const { container } = render(<MarkdownText text={source} />);
    expect(container.querySelector('.formula-card')).toBeNull();
    expect(container.querySelector('pre code.language-json')?.textContent).toContain(
      '"title":"Not a formula fence"',
    );
    expect(container.querySelector('pre code.language-ts')?.textContent).toContain(
      'const equation = 1;',
    );
  });

  it('updates the graph when a slider changes and resets to the initial values', async () => {
    const { container } = render(<FormulaExplainer code={formulaJson()} />);
    await waitFor(() => {
      expect(container.querySelector('.formula-plot-host .recharts-line-curve')).not.toBeNull();
    });
    const curve = container.querySelector('.formula-plot-host .recharts-line-curve');
    const initialPath = curve?.getAttribute('d') ?? '';
    const slider = screen.getByRole('slider', { name: 'Fraction converted (fraction)' });
    expect(slider).toHaveValue('1');
    expect(screen.getByRole('button', { name: 'Reset values' })).toBeDisabled();

    fireEvent.change(slider, { target: { value: '0.5' } });
    await waitFor(() => {
      expect(slider).toHaveValue('0.5');
      expect(
        container.querySelector('.formula-plot-host .recharts-line-curve')?.getAttribute('d'),
      ).not.toBe(initialPath);
    });
    expect(screen.getByRole('button', { name: 'Reset values' })).toBeEnabled();
    expect(container.querySelector('.formula-slider-value')?.textContent).toBe('0.5');

    fireEvent.click(screen.getByRole('button', { name: 'Reset values' }));
    await waitFor(() => {
      expect(slider).toHaveValue('1');
      expect(
        container.querySelector('.formula-plot-host .recharts-line-curve')?.getAttribute('d'),
      ).toBe(initialPath);
    });
  });

  it('explains an invalid graph range when no finite points can be plotted', () => {
    render(
      <FormulaExplainer
        code={formulaJson({
          explore: {
            xLabel: 'x',
            yLabel: 'sqrt(x)',
            xMin: -4,
            xMax: -1,
            expression: 'sqrt(x)',
            variables: [],
          },
          symbols: [{ tex: 'x', name: 'Input', meaning: 'A real number.' }],
        })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('No finite points in this range');
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('shows an error card with raw source for malformed JSON without breaking the answer', () => {
    const broken = '{"title":"Mass–energy equivalence",';
    const { container } = render(
      <MarkdownText text={fence(broken, 'Before the card', 'After the card')} />,
    );
    expect(container.textContent).toContain('Before the card');
    expect(container.textContent).toContain('After the card');
    const card = container.querySelector<HTMLElement>('.formula-card-invalid');
    expect(card?.dataset['phase']).toBe('error');
    expect(card?.querySelector('.formula-kind')?.textContent).toBe('invalid');
    expect(screen.getByRole('alert').textContent).toContain('Invalid formula JSON');
    expect(card?.querySelector('.formula-source')?.textContent).toBe(broken);
    expect(container.querySelector('.formula-main')).toBeNull();
  });

  it('shows the validation path for an invalid schema instead of crashing', () => {
    const json = formulaJson({
      steps: [{ title: 'Only one step', tex: 'E = mc^2', detail: 'Missing a second step.' }],
    });
    const { container } = render(<FormulaExplainer code={json} />);
    expect(screen.getByRole('alert').textContent).toContain('steps');
    expect(container.querySelector('.formula-source')?.textContent).toBe(json);
    expect(container.querySelector('.formula-main')).toBeNull();
  });

  it('handles an empty formula block and disables Copy', () => {
    const { container } = render(<MarkdownText text={'```formula\n\n```'} />);
    expect(screen.getByRole('alert').textContent).toContain('empty');
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled();
    expect(container.querySelector('.formula-source')).toBeNull();
  });

  it('escapes AI text and keeps KaTeX trust disabled for formula TeX', () => {
    const title = '<img src=x onerror=alert(1)>';
    const meaning = '<script>alert(1)</script>';
    const dangerousTex = '\\href{javascript:alert(1)}{click}';
    const { container } = render(
      <FormulaExplainer
        code={formulaJson({
          title,
          formula: dangerousTex,
          plainMeaning: meaning,
          steps: [
            {
              title: 'Step one',
              tex: dangerousTex,
              detail: 'Bad link should not become an anchor.',
            },
            { title: 'Step two', tex: 'E = mc^2', detail: 'Normal formula still renders.' },
          ],
          explore: undefined,
        })}
      />,
    );
    expect(container.querySelector('.formula-title')?.textContent).toBe(title);
    expect(container.textContent).toContain(meaning);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('[href]')).toBeNull();
    expect(container.querySelector('.formula-step-tex .katex')).not.toBeNull();
  });

  it('toggles to raw source and copies the JSON', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const json = formulaJson({ explore: undefined });
    const { container } = render(<FormulaExplainer code={json} />);

    expect(container.querySelector('.formula-body')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(container.querySelector('.formula-body')).toBeNull();
    expect(container.querySelector('.formula-source')?.textContent).toBe(json);
    expect(screen.getByRole('button', { name: 'Explainer' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(json);
    });
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Explainer' }));
    expect(container.querySelector('.formula-body')).not.toBeNull();
  });
});
