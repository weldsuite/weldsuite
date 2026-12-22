/**
 * The "Custom formula" of a stage's calculation bar: a small arithmetic
 * language over the stage's deals, read by a recursive descent parser. Never
 * `eval` or `new Function`: the formula is saved in the pipeline's settings,
 * which other people's browsers render.
 *
 *   expression := term (("+" | "-") term)*
 *   term       := factor (("*" | "/") factor)*
 *   factor     := "-" factor | number | variable | function "(" args ")" | "(" expression ")"
 *
 * Variables: `total_value`, `average_value`, `count`. `deals` is the list of
 * the deals' values, for SUM, AVG, MIN, MAX and COUNT only.
 *
 * Every value knows whether it is money, so the result is shown as an amount
 * (`total_value * 0.9`) or as a plain number (`count / 2`,
 * `total_value / average_value`).
 */

/** A formula longer than this is refused, which also bounds how deep it nests. */
export const MAX_FORMULA_LENGTH = 200;

interface Value {
  value: number;
  money: boolean;
}

type Scope = readonly number[];
type Node = (deals: Scope) => Value;

const sum = (values: readonly number[]) => values.reduce((total, n) => total + n, 0);
const average = (values: readonly number[]) => (values.length > 0 ? sum(values) / values.length : 0);

const VARIABLES: Record<string, Node> = {
  total_value: (deals) => ({ value: sum(deals), money: true }),
  average_value: (deals) => ({ value: average(deals), money: true }),
  count: (deals) => ({ value: deals.length, money: false }),
};

const FUNCTIONS: Record<string, (values: readonly number[]) => number> = {
  sum,
  avg: average,
  min: (values) => (values.length > 0 ? values.reduce((a, b) => Math.min(a, b)) : 0),
  max: (values) => (values.length > 0 ? values.reduce((a, b) => Math.max(a, b)) : 0),
  count: (values) => values.length,
};

/** A number, a name or a sign, after any spaces. */
const TOKEN = /\s*(\d+(?:\.\d+)?|\.\d+|[A-Za-z_]\w*|[-+*/(),])/y;

type Token = { type: 'number'; value: number } | { type: 'name'; value: string } | { type: 'symbol'; value: string };

class Invalid extends Error {}

function toToken(text: string): Token {
  if (/^[\d.]/.test(text)) return { type: 'number', value: Number(text) };
  if (/^[A-Za-z_]/.test(text)) return { type: 'name', value: text.toLowerCase() };
  return { type: 'symbol', value: text };
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const text = source.trimEnd();
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const match = TOKEN.exec(text);
    if (!match) throw new Invalid();
    tokens.push(toToken(match[1]));
  }
  return tokens;
}

function operate(operator: string, left: Value, right: Value): Value {
  switch (operator) {
    case '+':
      return { value: left.value + right.value, money: left.money || right.money };
    case '-':
      return { value: left.value - right.value, money: left.money || right.money };
    case '*':
      return { value: left.value * right.value, money: left.money !== right.money };
    default:
      // Money over money is a ratio; anything over money is a number.
      return { value: left.value / right.value, money: left.money && !right.money };
  }
}

/** `total_value`, `average_value`, or `deals` under anything but COUNT. */
function readsAmounts(tokens: Token[]): boolean {
  const open: string[] = [];
  return tokens.some((token, at) => {
    if (token.value === '(') {
      const before = tokens[at - 1];
      open.push(before?.type === 'name' ? before.value : '');
    } else if (token.value === ')') open.pop();
    if (token.value === 'total_value' || token.value === 'average_value') return true;
    return token.value === 'deals' && open.at(-1) !== 'count';
  });
}

function parse(tokens: Token[]): Node {
  let at = 0;

  const isSymbol = (symbol: string) => {
    const token = tokens[at];
    return token?.type === 'symbol' && token.value === symbol;
  };
  const take = (symbol: string) => {
    if (!isSymbol(symbol)) return false;
    at += 1;
    return true;
  };
  const expect = (symbol: string) => {
    if (!take(symbol)) throw new Invalid();
  };

  const binary = (operators: string[], next: () => Node): Node => {
    let node = next();
    for (let operator = operators.find(take); operator; operator = operators.find(take)) {
      const left = node;
      const right = next();
      const applied = operator;
      node = (deals) => operate(applied, left(deals), right(deals));
    }
    return node;
  };

  const expression = (): Node => binary(['+', '-'], term);
  const term = (): Node => binary(['*', '/'], factor);

  /** A function's arguments, `deals` among them standing for every deal's value. */
  const call = (apply: (values: readonly number[]) => number, isCount: boolean): Node => {
    expect('(');
    const args: ((deals: Scope) => Value[])[] = [];
    do {
      const token = tokens[at];
      if (token?.type === 'name' && token.value === 'deals') {
        at += 1;
        args.push((deals) => deals.map((value) => ({ value, money: true })));
      } else {
        const argument = expression();
        args.push((deals) => [argument(deals)]);
      }
    } while (take(','));
    expect(')');
    return (deals) => {
      const values = args.flatMap((argument) => argument(deals));
      // An empty list is money too: it can only have come from `deals`.
      const money = !isCount && (values.length === 0 || values.some((v) => v.money));
      return { value: apply(values.map((v) => v.value)), money };
    };
  };

  function factor(): Node {
    if (take('-')) {
      const inner = factor();
      return (deals) => {
        const { value, money } = inner(deals);
        return { value: -value, money };
      };
    }
    if (take('(')) {
      const inner = expression();
      expect(')');
      return inner;
    }
    const token = tokens[at];
    at += 1;
    if (token?.type === 'number') return () => ({ value: token.value, money: false });
    if (token?.type !== 'name') throw new Invalid();
    if (isSymbol('(') && Object.hasOwn(FUNCTIONS, token.value)) {
      return call(FUNCTIONS[token.value], token.value === 'count');
    }
    if (Object.hasOwn(VARIABLES, token.value)) return VARIABLES[token.value];
    throw new Invalid();
  }

  const root = expression();
  if (at !== tokens.length) throw new Invalid();
  return root;
}

export interface Formula {
  /** Runs over a set of deal values. A division by zero comes out as `Infinity` or `NaN`. */
  run: Node;
  /** Whether the deals' amounts matter, so deals of different currencies can't be taken together. */
  usesAmounts: boolean;
}

/** The formula ready to run, or null when it isn't one. */
export function compileFormula(source: string): Formula | null {
  if (source.length > MAX_FORMULA_LENGTH) return null;
  try {
    const tokens = tokenize(source);
    const run = parse(tokens);
    return { run, usesAmounts: readsAmounts(tokens) };
  } catch (error) {
    if (error instanceof Invalid) return null;
    throw error;
  }
}
