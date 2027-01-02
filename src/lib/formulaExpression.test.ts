import { describe, expect, it } from 'vitest';
import {
  evaluateFormulaExpression,
  inferFormulaAxisAlias,
  parseFormulaExpression,
  sampleFormulaExpression,
} from './formulaExpression';

function parse(expression: string, variables: readonly string[] = [], axisKey = 'x') {
  const result = parseFormulaExpression(expression, variables, axisKey);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error);
  return result.ast;
}

function parseError(expression: string, variables: readonly string[] = []): string {
  const result = parseFormulaExpression(expression, variables);
  expect(result.ok).toBe(false);
  return result.ok ? '' : result.error;
}

describe('parseFormulaExpression', () => {
  it('evaluates arithmetic with standard precedence and right-associative powers', () => {
    expect(evaluateFormulaExpression(parse('2 + 3 * 4'), {})).toBe(14);
    expect(evaluateFormulaExpression(parse('(2 + 3) * 4'), {})).toBe(20);
    expect(evaluateFormulaExpression(parse('2^3^2'), {})).toBe(512);
    expect(evaluateFormulaExpression(parse('-3^2'), {})).toBe(-9);
    expect(evaluateFormulaExpression(parse('(-3)^2'), {})).toBe(9);
    expect(evaluateFormulaExpression(parse('2^-2'), {})).toBe(0.25);
    expect(evaluateFormulaExpression(parse('1e3 + .5'), {})).toBe(1000.5);
  });

  it('supports variables, constants, and the documented math functions', () => {
    const ast = parse('a*x^2 + b*x + c', ['a', 'b', 'c', 'x']);
    expect(evaluateFormulaExpression(ast, { a: 2, b: -3, c: 1, x: 4 })).toBe(21);
    expect(evaluateFormulaExpression(parse('pi'), {})).toBe(Math.PI);
    expect(evaluateFormulaExpression(parse('e'), {})).toBe(Math.E);
    expect(evaluateFormulaExpression(parse('sqrt(abs(-9)) + sin(0) + cos(0)'), {})).toBe(4);
    expect(evaluateFormulaExpression(parse('exp(0) + log(e) + ln(1)'), {})).toBe(2);
    expect(evaluateFormulaExpression(parse('sqrt(16)'), {})).toBe(4);
  });

  it('rejects implicit multiplication, equals signs, unknown symbols, and bad syntax', () => {
    expect(parseError('2x', ['x'])).toContain('Use "*" for multiplication');
    expect(parseError('E = mc^2')).toContain('without "="');
    expect(parseError('2 * mystery', ['m'])).toContain('Unknown symbol "mystery"');
    expect(parseError('mystery(2)', ['x'])).toContain('Unknown function "mystery"');
    expect(parseError('(x + 1', ['x'])).toContain('Missing ")"');
    expect(parseError('x +', ['x'])).toContain('ended unexpectedly');
    expect(parseError('')).toContain('empty');
    expect(parseError('2; 3')).toContain('Use only numbers');
    expect(parseError('x'.repeat(201), ['x'])).toContain('too long');
  });

  it('returns NaN for missing runtime variables instead of throwing', () => {
    expect(evaluateFormulaExpression(parse('a + 1', ['a']), {})).toBeNaN();
  });

  it('infers one undeclared horizontal symbol when the expression does not use x', () => {
    expect(inferFormulaAxisAlias('a*3.5 + 10', [])).toBe('a');
    expect(inferFormulaAxisAlias('rate*x + 2', ['rate'])).toBeNull();
    expect(inferFormulaAxisAlias('a + b', [])).toBeNull();
    expect(inferFormulaAxisAlias('sin(x)', [])).toBeNull();
    expect(inferFormulaAxisAlias('m * 2', ['m'])).toBeNull();
  });

  it('parses and samples expressions using an inferred or explicit axis alias', () => {
    const aliased = parse('a*3.5 + 10', [], 'a');
    expect(evaluateFormulaExpression(aliased, { a: 2 })).toBe(17);
    expect(sampleFormulaExpression(aliased, -1, 1, {}, 3, 'a')).toEqual([
      { x: -1, y: 6.5 },
      { x: 0, y: 10 },
      { x: 1, y: 13.5 },
    ]);
    expect(parseFormulaExpression('a*3.5 + 10', []).ok).toBe(false);
  });
});

describe('sampleFormulaExpression', () => {
  it('samples a curve over the requested domain using slider values', () => {
    const ast = parse('m * x^2', ['m', 'x']);
    const points = sampleFormulaExpression(ast, -2, 2, { m: 2 }, 5);
    expect(points).toEqual([
      { x: -2, y: 8 },
      { x: -1, y: 2 },
      { x: 0, y: 0 },
      { x: 1, y: 2 },
      { x: 2, y: 8 },
    ]);
  });

  it('omits non-finite and explosively large values', () => {
    const reciprocal = parse('1 / x', ['x']);
    const points = sampleFormulaExpression(reciprocal, 0, 1, {}, 9);
    expect(points.length).toBe(8);
    expect(points.every((point) => point.x !== 0 && Number.isFinite(point.y))).toBe(true);

    const huge = parse('2^(x * 10000)', ['x']);
    expect(sampleFormulaExpression(huge, 2, 3, {}, 8)).toEqual([]);
  });

  it('clamps the sample count and rejects invalid domains', () => {
    const ast = parse('x', ['x']);
    expect(sampleFormulaExpression(ast, 0, 1, {}, 2)).toHaveLength(2);
    expect(sampleFormulaExpression(ast, 0, 1, {}, 9999)).toHaveLength(160);
    expect(sampleFormulaExpression(ast, 1, 1, {}, 8)).toEqual([]);
    expect(sampleFormulaExpression(ast, 0, Number.POSITIVE_INFINITY, {}, 8)).toEqual([]);
  });
});
