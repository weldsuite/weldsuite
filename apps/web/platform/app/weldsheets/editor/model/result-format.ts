import { formatCategory, parseFormula, type AstNode } from '@weldsuite/sheets-engine';

type Ref = Extract<AstNode, { type: 'ref' }>['ref'];

/**
 * The number format a formula's result is in, from the cells it reads: the
 * sum of euros is euros. `formatAt` gives the format of the cells a
 * reference points at. Undefined when nothing says so.
 */
export function resultFormat(formula: string, formatAt: (ref: Ref) => string | undefined): string | undefined {
  try {
    return formatOf(parseFormula(formula), formatAt);
  } catch {
    return undefined;
  }
}

/** Functions whose result is of the same kind as one of their arguments: which one (the second is used when the first is left out). */
const SAME_KIND: Record<string, [number, number?]> = {
  SUM: [0],
  AVERAGE: [0],
  MIN: [0],
  MAX: [0],
  MEDIAN: [0],
  LARGE: [0],
  SMALL: [0],
  ABS: [0],
  ROUND: [0],
  ROUNDUP: [0],
  ROUNDDOWN: [0],
  IFERROR: [0],
  IF: [1, 2],
  SUBTOTAL: [1],
  SUMIF: [2, 0],
  AVERAGEIF: [2, 0],
  SUMIFS: [0],
  AVERAGEIFS: [0],
  MINIFS: [0],
  MAXIFS: [0],
};

function formatOf(node: AstNode | undefined, formatAt: (ref: Ref) => string | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === 'ref') return formatAt(node.ref);
  if (node.type === 'unary') return money(formatOf(node.arg, formatAt));
  if (node.type === 'binary') return formatOfBinary(node, formatAt);
  if (node.type !== 'call') return undefined;
  const which = SAME_KIND[node.name.toUpperCase()];
  if (!which) return undefined;
  const [first, second] = which;
  const own = formatOf(node.args[first], formatAt);
  return own ?? (second === undefined ? undefined : formatOf(node.args[second], formatAt));
}

/** Money plus, minus or times something is money, and so is money divided by a number; anything else says nothing. */
function formatOfBinary(node: Extract<AstNode, { type: 'binary' }>, formatAt: (ref: Ref) => string | undefined): string | undefined {
  const left = money(formatOf(node.left, formatAt));
  const right = money(formatOf(node.right, formatAt));
  if (node.op === '+' || node.op === '-') return left ?? right;
  if (node.op === '*') return left && right ? undefined : (left ?? right);
  return node.op === '/' && !right ? left : undefined;
}

function money(numFmt: string | undefined): string | undefined {
  return formatCategory(numFmt) === 'currency' ? numFmt : undefined;
}
