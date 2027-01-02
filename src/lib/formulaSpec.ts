import { z } from 'zod';
import { inferFormulaAxisAlias, parseFormulaExpression } from './formulaExpression';

export const MAX_FORMULA_SOURCE_CHARS = 32_000;
export const MAX_FORMULA_SYMBOLS = 12;
export const MAX_FORMULA_STEPS = 8;
export const MAX_FORMULA_VARIABLES = 4;
export const MAX_FORMULA_ASSUMPTIONS = 4;
export const MAX_FORMULA_ABS_VALUE = 1_000_000_000_000;

export const FORMULA_RESERVED_KEYS: readonly string[] = [
  'x',
  'pi',
  'e',
  'sqrt',
  'abs',
  'sin',
  'cos',
  'tan',
  'exp',
  'log',
  'ln',
  'sign',
  'floor',
  'ceil',
  'round',
];

export interface FormulaSymbol {
  readonly tex: string;
  readonly name: string;
  readonly meaning: string;
  readonly unit?: string;
}

export interface FormulaStep {
  readonly title: string;
  readonly tex: string;
  readonly detail: string;
}

export interface FormulaExample {
  readonly setup: string;
  readonly work: string;
  readonly result: string;
}

export interface FormulaVariable {
  readonly key: string;
  readonly symbol: string;
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit?: string;
}

export interface FormulaExplore {
  readonly xKey: string;
  readonly xLabel: string;
  readonly yLabel: string;
  readonly xMin: number;
  readonly xMax: number;
  readonly expression: string;
  readonly variables: readonly FormulaVariable[];
}

export interface FormulaSpec {
  readonly title: string;
  readonly formula: string;
  readonly plainMeaning: string;
  readonly why: string;
  readonly symbols: readonly FormulaSymbol[];
  readonly steps: readonly FormulaStep[];
  readonly example?: FormulaExample;
  readonly assumptions: readonly string[];
  readonly commonMistake?: string;
  readonly explore?: FormulaExplore;
}

export type FormulaParseResult =
  | { readonly ok: true; readonly spec: FormulaSpec }
  | { readonly ok: false; readonly error: string };

const requiredText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} must be at most ${max} characters.`);

const optionalText = (max: number, label: string) =>
  z.string().trim().max(max, `${label} must be at most ${max} characters.`).optional();

const boundedNumber = z
  .number({ error: 'Must be a finite number.' })
  .min(-MAX_FORMULA_ABS_VALUE, 'Number is too large or too small to plot safely.')
  .max(MAX_FORMULA_ABS_VALUE, 'Number is too large or too small to plot safely.');

const symbolSchema = z.object({
  tex: requiredText(80, 'Symbol TeX'),
  name: requiredText(80, 'Symbol name'),
  meaning: requiredText(280, 'Symbol meaning'),
  unit: optionalText(40, 'Symbol unit'),
});

const stepSchema = z.object({
  title: requiredText(100, 'Step title'),
  tex: requiredText(400, 'Step formula'),
  detail: requiredText(420, 'Step explanation'),
});

const exampleSchema = z.object({
  setup: requiredText(260, 'Example setup'),
  work: requiredText(360, 'Example working'),
  result: requiredText(180, 'Example result'),
});

const variableSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(
      /^[a-z][a-z0-9_]{0,15}$/,
      'Variable keys must be short lowercase identifiers such as m, a, or rate.',
    ),
  symbol: requiredText(24, 'Variable symbol'),
  label: requiredText(48, 'Variable label'),
  value: boundedNumber,
  min: boundedNumber,
  max: boundedNumber,
  step: z
    .number({ error: 'Step must be a finite number.' })
    .positive('Step must be greater than zero.')
    .max(MAX_FORMULA_ABS_VALUE, 'Step is too large.'),
  unit: optionalText(24, 'Variable unit'),
});

const exploreSchema = z.object({
  xKey: z
    .string()
    .trim()
    .regex(
      /^[a-z][a-z0-9_]{0,15}$/,
      'xKey must be a short lowercase identifier such as x, a, or t.',
    )
    .optional(),
  xLabel: requiredText(60, 'X-axis label'),
  yLabel: requiredText(60, 'Y-axis label'),
  xMin: boundedNumber,
  xMax: boundedNumber,
  expression: requiredText(200, 'Graph expression'),
  variables: z
    .array(variableSchema)
    .max(MAX_FORMULA_VARIABLES, `Use at most ${MAX_FORMULA_VARIABLES} interactive variables.`),
});

const formulaSpecSchema = z
  .object({
    title: requiredText(140, 'Title'),
    formula: requiredText(300, 'Formula'),
    plainMeaning: requiredText(600, 'Plain meaning'),
    why: requiredText(900, 'Why it exists'),
    symbols: z
      .array(symbolSchema)
      .min(1, 'Add at least one symbol.')
      .max(MAX_FORMULA_SYMBOLS, `Use at most ${MAX_FORMULA_SYMBOLS} symbols.`),
    steps: z
      .array(stepSchema)
      .min(2, 'Add at least two explanation steps.')
      .max(MAX_FORMULA_STEPS, `Use at most ${MAX_FORMULA_STEPS} steps.`),
    example: exampleSchema.optional(),
    assumptions: z
      .array(requiredText(220, 'Assumption'))
      .max(MAX_FORMULA_ASSUMPTIONS, `Use at most ${MAX_FORMULA_ASSUMPTIONS} assumptions.`)
      .optional(),
    commonMistake: optionalText(400, 'Common mistake'),
    explore: exploreSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const explore = value.explore;
    if (explore === undefined) {
      return;
    }
    if (explore.xMax <= explore.xMin) {
      ctx.addIssue({
        code: 'custom',
        path: ['explore', 'xMax'],
        message: 'xMax must be greater than xMin.',
      });
    }
    const seenKeys = new Set<string>();
    explore.variables.forEach((variable, index) => {
      if (FORMULA_RESERVED_KEYS.includes(variable.key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['explore', 'variables', index, 'key'],
          message: `"${variable.key}" is reserved. Choose a different variable key.`,
        });
      }
      if (seenKeys.has(variable.key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['explore', 'variables', index, 'key'],
          message: `Variable key "${variable.key}" is duplicated.`,
        });
      }
      seenKeys.add(variable.key);
      if (variable.max <= variable.min) {
        ctx.addIssue({
          code: 'custom',
          path: ['explore', 'variables', index, 'max'],
          message: 'Variable max must be greater than min.',
        });
      }
      if (variable.value < variable.min || variable.value > variable.max) {
        ctx.addIssue({
          code: 'custom',
          path: ['explore', 'variables', index, 'value'],
          message: 'Variable value must be between min and max.',
        });
      }
      if (variable.max > variable.min && variable.step > variable.max - variable.min) {
        ctx.addIssue({
          code: 'custom',
          path: ['explore', 'variables', index, 'step'],
          message: 'Variable step must not exceed its min-to-max range.',
        });
      }
    });
    if (explore.xKey !== undefined) {
      if (explore.xKey !== 'x' && FORMULA_RESERVED_KEYS.includes(explore.xKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['explore', 'xKey'],
          message: `"${explore.xKey}" is reserved. Choose a different horizontal variable key.`,
        });
      }
      if (seenKeys.has(explore.xKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['explore', 'xKey'],
          message: `xKey "${explore.xKey}" duplicates a slider variable key.`,
        });
      }
    }
  });

function resolveExploreXKey(
  expression: string,
  xLabel: string,
  variableKeys: readonly string[],
  explicitXKey: string | undefined,
): { readonly ok: true; readonly xKey: string } | { readonly ok: false; readonly error: string } {
  if (explicitXKey !== undefined) {
    const parsed = parseFormulaExpression(expression, variableKeys, explicitXKey);
    return parsed.ok ? { ok: true, xKey: explicitXKey } : { ok: false, error: parsed.error };
  }
  const direct = parseFormulaExpression(expression, variableKeys);
  if (direct.ok) {
    return { ok: true, xKey: 'x' };
  }
  const alias = inferFormulaAxisAlias(expression, variableKeys);
  if (alias !== null) {
    const labelWords = xLabel.toLowerCase().split(/[^a-z0-9_]+/);
    const likelyAxis = alias.length <= 2 || labelWords.includes(alias);
    if (likelyAxis) {
      const parsed = parseFormulaExpression(expression, variableKeys, alias);
      if (parsed.ok) {
        return { ok: true, xKey: alias };
      }
    }
  }
  return { ok: false, error: direct.error };
}

function compactError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return 'The formula explanation is invalid.';
  const path = issue.path.length > 0 ? issue.path.join('.') : 'formula';
  const message = `${path}: ${issue.message}`;
  return message.length > 240 ? `${message.slice(0, 237)}...` : message;
}

function boundedError(message: string): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  return clean.length > 220 ? `${clean.slice(0, 217)}...` : clean;
}

function cleanUnit(unit: string | undefined): { readonly unit?: string } {
  return unit !== undefined && unit !== '' ? { unit } : {};
}

/**
 * Parse and validate an AI-authored `formula` fence. Never evaluates code and
 * never throws; invalid or oversized output becomes a readable error string.
 */
export function parseFormulaSpec(source: string): FormulaParseResult {
  if (typeof source !== 'string') {
    return { ok: false, error: 'Formula source is not text.' };
  }
  const trimmed = source.trim();
  if (trimmed === '') {
    return { ok: false, error: 'This formula block is empty.' };
  }
  if (trimmed.length > MAX_FORMULA_SOURCE_CHARS) {
    return {
      ok: false,
      error: `Formula block is too large (limit ${MAX_FORMULA_SOURCE_CHARS.toLocaleString('en-US')} characters).`,
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch (cause) {
    const detail = cause instanceof Error ? boundedError(cause.message) : 'Invalid JSON.';
    return { ok: false, error: `Invalid formula JSON: ${detail}` };
  }
  const parsed = formulaSpecSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: compactError(parsed.error) };
  }
  const value = parsed.data;
  const commonMistake =
    value.commonMistake !== undefined && value.commonMistake !== ''
      ? value.commonMistake
      : undefined;
  const assumptions = value.assumptions ?? [];
  const example =
    value.example === undefined
      ? undefined
      : { setup: value.example.setup, work: value.example.work, result: value.example.result };
  let explore: FormulaExplore | undefined;
  if (value.explore !== undefined) {
    const axis = resolveExploreXKey(
      value.explore.expression,
      value.explore.xLabel,
      value.explore.variables.map((variable) => variable.key),
      value.explore.xKey,
    );
    if (!axis.ok) {
      return { ok: false, error: `explore.expression: ${axis.error}` };
    }
    explore = {
      xKey: axis.xKey,
      xLabel: value.explore.xLabel,
      yLabel: value.explore.yLabel,
      xMin: value.explore.xMin,
      xMax: value.explore.xMax,
      expression: value.explore.expression.trim(),
      variables: value.explore.variables.map((variable) => ({
        key: variable.key,
        symbol: variable.symbol,
        label: variable.label,
        value: variable.value,
        min: variable.min,
        max: variable.max,
        step: variable.step,
        ...cleanUnit(variable.unit),
      })),
    };
  }
  return {
    ok: true,
    spec: {
      title: value.title,
      formula: value.formula,
      plainMeaning: value.plainMeaning,
      why: value.why,
      symbols: value.symbols.map((symbol) => ({
        tex: symbol.tex,
        name: symbol.name,
        meaning: symbol.meaning,
        ...cleanUnit(symbol.unit),
      })),
      steps: value.steps.map((step) => ({
        title: step.title,
        tex: step.tex,
        detail: step.detail,
      })),
      assumptions,
      ...(commonMistake !== undefined ? { commonMistake } : {}),
      ...(example !== undefined ? { example } : {}),
      ...(explore !== undefined ? { explore } : {}),
    },
  };
}
