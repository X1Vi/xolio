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

    expect(
      await screen.findByRole('img', { name: /Graph of Energy released/ }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(container.querySelector('.formula-plot-host .recharts-line-curve')).not.toBeNull();
    });
    expect(container.querySelector('.recharts-wrapper')?.innerHTML).not.toContain('NaN');
  });

  it('renders the reported linearity-of-expectation answer with its inferred a-axis graph', async () => {
    const reported = {
      title: 'Linearity of expectation',
      formula: 'E[aX + b] = a\\,E[X] + b, \\qquad E[X + Y] = E[X] + E[Y]',
      plainMeaning:
        'Expected value is a weighted average, so stretching or shifting every outcome stretches or shifts the average by the same amounts, and the average of a sum is the sum of the averages.',
      why: 'Expectation is built by multiplying each outcome by its probability and adding. Both operations — scaling and adding — pass straight through that multiply-and-add recipe, so the rules hold automatically and need no assumption about how X and Y are related.',
      symbols: [
        {
          tex: 'E[\\cdot]',
          name: 'Expected value',
          meaning: 'The probability-weighted average of a random variable.',
          unit: 'same as X',
        },
        {
          tex: 'X, Y',
          name: 'Random variables',
          meaning: 'Uncertain quantities whose averages we want.',
          unit: 'any',
        },
        {
          tex: 'a',
          name: 'Scale factor',
          meaning: 'A constant that multiplies every outcome of X.',
          unit: 'dimensionless',
        },
        {
          tex: 'b',
          name: 'Shift',
          meaning: 'A constant added to every outcome of X.',
          unit: 'same as X',
        },
      ],
      steps: [
        {
          title: 'Start from the definition',
          tex: 'E[X] = \\sum_i x_i\\,P(X = x_i)',
          detail: 'Expectation is multiply each value by its probability, then add.',
        },
        {
          title: 'Apply it to aX + b',
          tex: 'E[aX+b] = \\sum_i (a x_i + b)\\,P(X=x_i)',
          detail:
            'Every outcome is replaced by its scaled-and-shifted version; the probabilities are unchanged.',
        },
        {
          title: 'Split the sum',
          tex: '= a\\sum_i x_i P(X=x_i) + b\\sum_i P(X=x_i)',
          detail: 'Distributing the sum is ordinary algebra; the probabilities sum to 1.',
        },
        {
          title: 'Recognise the pieces',
          tex: '= a\\,E[X] + b',
          detail:
            'The first sum is the definition of E[X]; the second is 1, giving the constant rule E[c] = c.',
        },
        {
          title: 'Now add two variables',
          tex: 'E[X+Y] = \\sum_i\\sum_j (x_i + y_j)\\,P(x_i, y_j)',
          detail: 'Use the joint distribution over all pairs of outcomes.',
        },
        {
          title: 'Split and collapse to marginals',
          tex: '= \\sum_i x_i P(X=x_i) + \\sum_j y_j P(Y=y_j) = E[X] + E[Y]',
          detail:
            'Summing the joint probabilities over the other variable gives the marginal — and independence is never used.',
        },
      ],
      example: {
        setup: 'Let X be a fair die roll, so E[X] = 3.5, and define Y = 2X + 10.',
        work: 'E[Y] = 2·E[X] + 10 = 2(3.5) + 10 = 17. Directly: outcomes 12, 14, 16, 18, 20, 22 sum to 102, and 102/6 = 17.',
        result: 'Both routes give 17 — the rule and the brute-force average agree.',
      },
      assumptions: [
        'The expectations involved are finite.',
        'For the sum rule, no independence assumption is needed; for the product rule E[XY] = E[X]E[Y], independence is required.',
      ],
      commonMistake:
        'Assuming E[XY] = E[X]E[Y] always holds. It holds only when X and Y are independent; linearity covers sums and scalings, not products.',
      explore: {
        xLabel: 'Scale factor a',
        yLabel: 'E[aX + b] with E[X] = 3.5, b = 10',
        xMin: -3,
        xMax: 3,
        expression: 'a*3.5 + 10',
        variables: [],
      },
    };
    const { container } = render(
      <MarkdownText text={fence(JSON.stringify(reported), 'Linearity note.', 'End.')} />,
    );
    expect(container.querySelector('.formula-card-invalid')).toBeNull();
    expect(container.querySelector('.formula-title')?.textContent).toBe('Linearity of expectation');
    expect(container.querySelectorAll('.formula-step')).toHaveLength(6);
    expect(await screen.findByRole('img', { name: /Graph of E\[aX \+ b\]/ })).toBeInTheDocument();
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
