import { describe, expect, it } from 'vitest';
import {
  MAX_FORMULA_ASSUMPTIONS,
  MAX_FORMULA_SOURCE_CHARS,
  MAX_FORMULA_STEPS,
  MAX_FORMULA_SYMBOLS,
  MAX_FORMULA_VARIABLES,
  parseFormulaSpec,
} from './formulaSpec';

function rawSpec(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Mass–energy equivalence',
    formula: 'E = mc^2',
    plainMeaning: 'Mass and energy are two forms of the same thing.',
    why: 'The speed of light is the same for every observer, linking mass and energy.',
    symbols: [
      { tex: 'E', name: 'Energy', meaning: 'Rest energy of the object.', unit: 'J' },
      { tex: 'm', name: 'Mass', meaning: 'Amount of matter.', unit: 'kg' },
      { tex: 'c', name: 'Speed of light', meaning: 'Universal speed limit.', unit: 'm/s' },
    ],
    steps: [
      { title: 'Read the whole claim', tex: 'E = mc^2', detail: 'Mass has an energy equivalent.' },
      {
        title: 'See the conversion factor',
        tex: 'c^2 \\approx 9 \\times 10^{16}',
        detail: 'Squaring the speed of light makes a huge factor.',
      },
    ],
    example: { setup: 'm = 1 kg', work: 'E = 1 * (3 x 10^8)^2', result: '9 x 10^16 J' },
    assumptions: ['The object is at rest.'],
    commonMistake: 'Treating c squared as a speed.',
    explore: {
      xLabel: 'Mass (kg)',
      yLabel: 'Rest energy (J)',
      xMin: 0,
      xMax: 5,
      expression: 'm * 299792458^2',
      variables: [
        { key: 'm', symbol: 'm', label: 'Mass', value: 1, min: 0.1, max: 5, step: 0.1, unit: 'kg' },
      ],
    },
    ...overrides,
  };
}

function spec(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify(rawSpec(overrides));
}

const REPORTED_LINEARITY_JSON = JSON.stringify({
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
});

function expectFailure(source: string, fragment: string): void {
  const result = parseFormulaSpec(source);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toContain(fragment);
  }
}

describe('parseFormulaSpec', () => {
  it('parses a complete formula explanation with an interactive graph', () => {
    const result = parseFormulaSpec(spec());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.title).toBe('Mass–energy equivalence');
    expect(result.spec.formula).toBe('E = mc^2');
    expect(result.spec.symbols).toHaveLength(3);
    expect(result.spec.steps).toHaveLength(2);
    expect(result.spec.assumptions).toEqual(['The object is at rest.']);
    expect(result.spec.commonMistake).toBe('Treating c squared as a speed.');
    expect(result.spec.example?.result).toBe('9 x 10^16 J');
    expect(result.spec.explore?.expression).toBe('m * 299792458^2');
    expect(result.spec.explore?.variables[0]).toEqual({
      key: 'm',
      symbol: 'm',
      label: 'Mass',
      value: 1,
      min: 0.1,
      max: 5,
      step: 0.1,
      unit: 'kg',
    });
  });

  it('normalizes optional fields and accepts graph-free or slider-free explanations', () => {
    const graphFree = parseFormulaSpec(
      spec({
        title: '  Pythagorean theorem  ',
        example: undefined,
        assumptions: undefined,
        commonMistake: '   ',
        explore: undefined,
      }),
    );
    expect(graphFree.ok).toBe(true);
    if (!graphFree.ok) return;
    expect(graphFree.spec.title).toBe('Pythagorean theorem');
    expect(graphFree.spec.assumptions).toEqual([]);
    expect(graphFree.spec.example).toBeUndefined();
    expect(graphFree.spec.commonMistake).toBeUndefined();
    expect(graphFree.spec.explore).toBeUndefined();

    const noSliders = parseFormulaSpec(
      spec({
        explore: {
          xLabel: 'x',
          yLabel: 'sin(x)',
          xMin: -6.28,
          xMax: 6.28,
          expression: 'sin(x)',
          variables: [],
        },
        symbols: [{ tex: 'x', name: 'Angle', meaning: 'Angle in radians.' }],
        extraMetadata: 'ignored',
      }),
    );
    expect(noSliders.ok).toBe(true);
    if (noSliders.ok) {
      expect(noSliders.spec.symbols[0]?.unit).toBeUndefined();
      expect(noSliders.spec.explore?.variables).toEqual([]);
    }
  });

  it('accepts the reported linearity-of-expectation answer by inferring the a axis', () => {
    const result = parseFormulaSpec(REPORTED_LINEARITY_JSON);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.title).toBe('Linearity of expectation');
    expect(result.spec.steps).toHaveLength(6);
    expect(result.spec.explore?.xKey).toBe('a');
    expect(result.spec.explore?.expression).toBe('a*3.5 + 10');
    expect(result.spec.explore?.variables).toEqual([]);
  });

  it('supports an explicit horizontal-key alias and rejects reserved or duplicated xKey values', () => {
    const explore = rawSpec()['explore'] as Record<string, unknown>;
    const explicit = parseFormulaSpec(
      spec({
        explore: {
          ...explore,
          xKey: 't',
          xLabel: 'Time (s)',
          expression: 't^2 + 1',
          variables: [],
        },
      }),
    );
    expect(explicit.ok).toBe(true);
    if (explicit.ok) {
      expect(explicit.spec.explore?.xKey).toBe('t');
    }
    expectFailure(spec({ explore: { ...explore, xKey: 'sin' } }), 'reserved');
    expectFailure(spec({ explore: { ...explore, xKey: 'm' } }), 'duplicates');
    expectFailure(spec({ explore: { ...explore, xKey: 'Bad' } }), 'lowercase');
  });

  it('never throws on empty, oversized, malformed, or non-object input', () => {
    expectFailure('   ', 'empty');
    expectFailure('x'.repeat(MAX_FORMULA_SOURCE_CHARS + 1), 'too large');
    expectFailure('{broken', 'Invalid formula JSON');
    expectFailure('null', 'formula');
    expectFailure('[]', 'formula');
    expectFailure('"E=mc^2"', 'formula');
  });

  it('enforces structural limits', () => {
    expectFailure(spec({ title: '   ' }), 'title');
    expectFailure(spec({ formula: 'x'.repeat(301) }), 'formula');
    expectFailure(spec({ symbols: [] }), 'symbols');
    expectFailure(
      spec({
        symbols: Array.from({ length: MAX_FORMULA_SYMBOLS + 1 }, (_, index) => ({
          tex: `s${String(index)}`,
          name: 'Symbol',
          meaning: 'A symbol.',
        })),
      }),
      'symbols',
    );
    expectFailure(spec({ steps: [rawSpec()['steps'] as unknown[]] }), 'steps');
    const baseSteps = rawSpec()['steps'] as Record<string, unknown>[];
    expectFailure(spec({ steps: baseSteps.slice(0, 1) }), 'at least two');
    expectFailure(
      spec({
        steps: Array.from({ length: MAX_FORMULA_STEPS + 1 }, () => baseSteps[0]),
      }),
      'steps',
    );
    expectFailure(
      spec({
        assumptions: Array.from({ length: MAX_FORMULA_ASSUMPTIONS + 1 }, () => 'An assumption.'),
      }),
      'assumptions',
    );
    expectFailure(
      spec({ example: { setup: 'm = 1 kg', work: '', result: '1 J' } }),
      'example.work',
    );
    expectFailure(spec({ commonMistake: 'x'.repeat(401) }), 'commonMistake');
  });

  it('rejects unsafe or inconsistent graph ranges and variables', () => {
    const explore = rawSpec()['explore'] as Record<string, unknown>;
    expectFailure(spec({ explore: { ...explore, xMin: 5, xMax: 5 } }), 'xMax');
    expectFailure(spec({ explore: { ...explore, expression: 'cot(x)' } }), 'Unknown function');
    expectFailure(
      spec({ explore: { ...explore, expression: 'm * 299792458^2 + unknown' } }),
      'Unknown symbol',
    );
    expectFailure(spec({ explore: { ...explore, expression: '2m * x' } }), 'Use "*"');
    expectFailure(spec({ explore: { ...explore, expression: 'm = x' } }), 'without "="');
    expectFailure(
      spec({ explore: { ...explore, xMin: -1e13, xMax: 1 } }),
      'too large or too small',
    );
    const variables = explore['variables'] as Record<string, unknown>[];
    const variable = variables[0] ?? {};
    expectFailure(
      spec({ explore: { ...explore, variables: [{ ...variable, key: 'x' }] } }),
      'reserved',
    );
    expectFailure(
      spec({ explore: { ...explore, variables: [{ ...variable, key: 'sin' }] } }),
      'reserved',
    );
    expectFailure(
      spec({ explore: { ...explore, variables: [variable, { ...variable }] } }),
      'duplicated',
    );
    expectFailure(
      spec({ explore: { ...explore, variables: [{ ...variable, key: 'Bad' }] } }),
      'lowercase',
    );
    expectFailure(
      spec({ explore: { ...explore, variables: [{ ...variable, value: 10 }] } }),
      'between min and max',
    );
    expectFailure(
      spec({ explore: { ...explore, variables: [{ ...variable, min: 5, max: 1, value: 3 }] } }),
      'max must be greater',
    );
    expectFailure(
      spec({ explore: { ...explore, variables: [{ ...variable, step: 0 }] } }),
      'greater than zero',
    );
    expectFailure(
      spec({ explore: { ...explore, variables: [{ ...variable, step: 10 }] } }),
      'must not exceed',
    );
    expectFailure(
      spec({
        explore: {
          ...explore,
          variables: Array.from({ length: MAX_FORMULA_VARIABLES + 1 }, (_, index) => ({
            ...variable,
            key: `v${String(index)}`,
          })),
        },
      }),
      'at most',
    );
  });
});
