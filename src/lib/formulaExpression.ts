/**
 * Small, dependency-free expression parser/evaluator for Formula Explainer
 * graphs. It never calls eval/Function. AI-authored expressions are parsed
 * into a bounded AST and evaluated locally for plotting.
 */

export type FormulaExpressionNode =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'variable'; readonly name: string }
  | { readonly kind: 'negate'; readonly operand: FormulaExpressionNode }
  | {
      readonly kind: 'binary';
      readonly operator: '+' | '-' | '*' | '/' | '^';
      readonly left: FormulaExpressionNode;
      readonly right: FormulaExpressionNode;
    }
  | {
      readonly kind: 'function';
      readonly name: string;
      readonly argument: FormulaExpressionNode;
    };

export type FormulaExpressionParseResult =
  | { readonly ok: true; readonly ast: FormulaExpressionNode }
  | { readonly ok: false; readonly error: string };

export interface FormulaSamplePoint {
  readonly x: number;
  readonly y: number;
}

const MAX_TOKENS = 256;
const MAX_NODES = 320;
const MAX_SAMPLE_ABS = 1e30;

const FUNCTIONS: Readonly<Record<string, (value: number) => number>> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  exp: Math.exp,
  log: Math.log,
  ln: Math.log,
  sign: Math.sign,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
};

type Token =
  | { readonly kind: 'number'; readonly value: number; readonly at: number }
  | { readonly kind: 'ident'; readonly value: string; readonly at: number }
  | { readonly kind: 'op'; readonly value: '+' | '-' | '*' | '/' | '^'; readonly at: number }
  | { readonly kind: 'lparen'; readonly at: number }
  | { readonly kind: 'rparen'; readonly at: number }
  | { readonly kind: 'eof'; readonly at: number };

class FormulaExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaExpressionError';
  }
}

function at(value: string, index: number): string {
  return `at character ${String(index + 1)} in ${value}`;
}

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < expression.length) {
    const rest = expression.slice(index);
    const char = rest[0] ?? '';
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    const numberMatch = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (numberMatch !== null) {
      const raw = numberMatch[0];
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        throw new FormulaExpressionError(`Number is too large ${at(expression, index)}.`);
      }
      tokens.push({ kind: 'number', value, at: index });
      index += raw.length;
      continue;
    }
    const identMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (identMatch !== null) {
      const raw = identMatch[0];
      tokens.push({ kind: 'ident', value: raw, at: index });
      index += raw.length;
      continue;
    }
    if (char === '+' || char === '-' || char === '*' || char === '/' || char === '^') {
      tokens.push({ kind: 'op', value: char, at: index });
      index += 1;
      continue;
    }
    if (char === '(') {
      tokens.push({ kind: 'lparen', at: index });
      index += 1;
      continue;
    }
    if (char === ')') {
      tokens.push({ kind: 'rparen', at: index });
      index += 1;
      continue;
    }
    if (char === '=') {
      throw new FormulaExpressionError(
        `Write only the right-hand side of the equation, without "=" ${at(expression, index)}.`,
      );
    }
    throw new FormulaExpressionError(
      `Use only numbers, x, variable keys, + - * / ^, parentheses, and sqrt/abs/sin/cos/tan/exp/log ${at(expression, index)}.`,
    );
  }
  if (tokens.length > MAX_TOKENS) {
    throw new FormulaExpressionError('Expression is too complex.');
  }
  tokens.push({ kind: 'eof', at: expression.length });
  return tokens;
}

function parseExpression(
  expression: string,
  allowedVariables: ReadonlySet<string>,
): FormulaExpressionNode {
  const tokens = tokenize(expression);
  let cursor = 0;
  let nodes = 0;

  const peek = (): Token => tokens[cursor] ?? { kind: 'eof', at: expression.length };
  const take = (): Token => {
    const token = peek();
    cursor += 1;
    return token;
  };
  const create = (node: FormulaExpressionNode): FormulaExpressionNode => {
    nodes += 1;
    if (nodes > MAX_NODES) {
      throw new FormulaExpressionError('Expression is too complex.');
    }
    return node;
  };

  const parsePrimary = (): FormulaExpressionNode => {
    const token = take();
    if (token.kind === 'number') {
      return create({ kind: 'number', value: token.value });
    }
    if (token.kind === 'lparen') {
      const inner = parseAdditive();
      const closing = take();
      if (closing.kind !== 'rparen') {
        throw new FormulaExpressionError(`Missing ")" ${at(expression, token.at)}.`);
      }
      return inner;
    }
    if (token.kind === 'ident') {
      const lower = token.value.toLowerCase();
      if (peek().kind === 'lparen') {
        take();
        if (!(lower in FUNCTIONS)) {
          throw new FormulaExpressionError(
            `Unknown function "${token.value}". Use sqrt, abs, sin, cos, tan, exp, log, ln, sign, floor, ceil, or round.`,
          );
        }
        const argument = parseAdditive();
        const closing = take();
        if (closing.kind !== 'rparen') {
          throw new FormulaExpressionError(
            `Missing ")" after ${token.value}(…) ${at(expression, token.at)}.`,
          );
        }
        return create({ kind: 'function', name: lower, argument });
      }
      if (token.value === 'pi') {
        return create({ kind: 'number', value: Math.PI });
      }
      if (token.value === 'e') {
        return create({ kind: 'number', value: Math.E });
      }
      if (allowedVariables.has(token.value)) {
        return create({ kind: 'variable', name: token.value });
      }
      const known = [...allowedVariables].sort().join(', ');
      throw new FormulaExpressionError(
        `Unknown symbol "${token.value}" ${at(expression, token.at)}. Use x${known === '' ? '' : `, ${known}`}, or numeric constants.`,
      );
    }
    if (token.kind === 'eof') {
      throw new FormulaExpressionError('Expression ended unexpectedly.');
    }
    if (token.kind === 'op') {
      throw new FormulaExpressionError(`Unexpected "${token.value}" ${at(expression, token.at)}.`);
    }
    throw new FormulaExpressionError(`Unexpected ")" ${at(expression, token.at)}.`);
  };

  const parsePower = (): FormulaExpressionNode => {
    const base = parsePrimary();
    const next = peek();
    if (next.kind === 'op' && next.value === '^') {
      take();
      const exponent = parseUnary();
      return create({ kind: 'binary', operator: '^', left: base, right: exponent });
    }
    return base;
  };

  const parseUnary = (): FormulaExpressionNode => {
    const token = peek();
    if (token.kind === 'op' && (token.value === '+' || token.value === '-')) {
      take();
      const operand = parseUnary();
      return token.value === '-' ? create({ kind: 'negate', operand }) : operand;
    }
    return parsePower();
  };

  const parseMultiplicative = (): FormulaExpressionNode => {
    let left = parseUnary();
    for (;;) {
      const token = peek();
      if (token.kind === 'op' && (token.value === '*' || token.value === '/')) {
        take();
        const right = parseUnary();
        left = create({ kind: 'binary', operator: token.value, left, right });
      } else {
        return left;
      }
    }
  };

  const parseAdditive = (): FormulaExpressionNode => {
    let left = parseMultiplicative();
    for (;;) {
      const token = peek();
      if (token.kind === 'op' && (token.value === '+' || token.value === '-')) {
        take();
        const right = parseMultiplicative();
        left = create({ kind: 'binary', operator: token.value, left, right });
      } else {
        return left;
      }
    }
  };

  const ast = parseAdditive();
  const remaining = peek();
  if (remaining.kind !== 'eof') {
    if (remaining.kind === 'ident' && remaining.at > 0) {
      throw new FormulaExpressionError(
        `Use "*" for multiplication before "${remaining.value}" ${at(expression, remaining.at)}.`,
      );
    }
    const value = remaining.kind === 'op' || remaining.kind === 'ident' ? remaining.value : ')';
    throw new FormulaExpressionError(`Unexpected "${value}" ${at(expression, remaining.at)}.`);
  }
  return ast;
}

/**
 * If an expression does not use `x` and contains exactly one other plain
 * identifier not declared as a slider variable, return that identifier as a
 * candidate horizontal-axis symbol (for example `a` in `a*3.5 + 10`).
 */
export function inferFormulaAxisAlias(
  expression: string,
  variableKeys: readonly string[],
): string | null {
  let tokens: Token[];
  try {
    tokens = tokenize(expression.trim());
  } catch {
    return null;
  }
  const declared = new Set(variableKeys);
  const unknown = new Set<string>();
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.kind !== 'ident') continue;
    if (declared.has(token.value) || token.value === 'pi' || token.value === 'e') continue;
    const next = tokens[index + 1];
    if (next?.kind === 'lparen') continue;
    if (token.value === 'x') return null;
    unknown.add(token.value);
  }
  if (unknown.size !== 1) return null;
  const [candidate] = [...unknown];
  return candidate !== undefined && /^[a-z][a-z0-9_]{0,15}$/.test(candidate) ? candidate : null;
}

/** Parse an AI-authored right-hand-side expression without executing code. */
export function parseFormulaExpression(
  expression: string,
  allowedVariables: readonly string[],
  axisKey = 'x',
): FormulaExpressionParseResult {
  const trimmed = expression.trim();
  if (trimmed === '') {
    return { ok: false, error: 'Graph expression is empty.' };
  }
  if (trimmed.length > 200) {
    return { ok: false, error: 'Graph expression is too long (max 200 characters).' };
  }
  try {
    return { ok: true, ast: parseExpression(trimmed, new Set([axisKey, ...allowedVariables])) };
  } catch (cause) {
    if (cause instanceof FormulaExpressionError) {
      return { ok: false, error: cause.message };
    }
    return { ok: false, error: 'Could not parse the graph expression.' };
  }
}

/** Evaluate a parsed expression. Missing variables produce NaN. */
export function evaluateFormulaExpression(
  node: FormulaExpressionNode,
  scope: Readonly<Record<string, number>>,
): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'variable':
      return scope[node.name] ?? Number.NaN;
    case 'negate':
      return -evaluateFormulaExpression(node.operand, scope);
    case 'binary': {
      const left = evaluateFormulaExpression(node.left, scope);
      const right = evaluateFormulaExpression(node.right, scope);
      switch (node.operator) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          return left / right;
        case '^':
          return left ** right;
      }
      break;
    }
    case 'function': {
      const argument = evaluateFormulaExpression(node.argument, scope);
      const fn = FUNCTIONS[node.name];
      return fn === undefined ? Number.NaN : fn(argument);
    }
  }
  return Number.NaN;
}

/** Sample y = expression(x) over [xMin, xMax], omitting non-finite points. */
export function sampleFormulaExpression(
  ast: FormulaExpressionNode,
  xMin: number,
  xMax: number,
  variables: Readonly<Record<string, number>>,
  count = 64,
  axisKey = 'x',
): FormulaSamplePoint[] {
  const total = Math.min(160, Math.max(2, Math.round(count)));
  if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMax <= xMin) {
    return [];
  }
  const points: FormulaSamplePoint[] = [];
  for (let index = 0; index < total; index += 1) {
    const x = xMin + ((xMax - xMin) * index) / (total - 1);
    const y = evaluateFormulaExpression(ast, { ...variables, [axisKey]: x });
    if (Number.isFinite(y) && Math.abs(y) <= MAX_SAMPLE_ABS) {
      points.push({ x, y });
    }
  }
  return points;
}
