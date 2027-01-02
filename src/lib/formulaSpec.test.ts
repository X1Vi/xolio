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
