import { collectRefs, type Range } from '@weldsuite/sheets-engine';
import type { SheetController } from './sheet-controller';

/**
 * Rows of totals under a table. They add the table up and are no record of
 * it: sorting leaves them at the bottom, and a filter, chart or pivot table
 * made of "the table around this cell" does not count them in.
 */

/** Formulas that sum a column up. */
const AGGREGATE = /^\s*(SUM|SUBTOTAL|AGGREGATE|AVERAGE|COUNT|COUNTA|MIN|MAX|MEDIAN|PRODUCT)\s*\(/i;

/** What a row of totals is called, on its own: not "Total Energies", which is a supplier. */
const TOTAL_WORDS = [
  /^(grand|sub-?)?\s?totals?$|^sum$/i,
  /^(eind|sub)?totaal$|^(sub)?totaal generaal$|^som$/i,
  /^(sub)?total(es)?( general)?$|^suma$/i,
  /^(sous-)?total( général)?$|^totaux$|^somme$/i,
];

function isTotalWord(text: string): boolean {
  const word = text.trim();
  const name = word.endsWith(':') ? word.slice(0, -1).trimEnd() : word;
  return TOTAL_WORDS.some((words) => words.test(name));
}

/** The table's columns a row of totals adds up in: each with the first and last row it adds. */
function sums(ctl: SheetController, row: number, c1: number, c2: number): { col: number; r1: number; r2: number }[] {
  const out: { col: number; r1: number; r2: number }[] = [];
  const { sheet } = ctl;
  for (let col = c1; col <= c2; col++) {
    const f = sheet.cells.get(row, col)?.f;
    if (f === undefined || !AGGREGATE.test(f)) continue;
    for (const ref of collectRefs(f)) {
      const here = ref.sheet === null || ref.sheet.toLowerCase() === sheet.name.toLowerCase();
      if (here && ref.kind === 'range' && ref.c1 <= col && ref.c2 >= col && ref.r1 < ref.r2 && ref.r2 < row) out.push({ col, r1: ref.r1, r2: ref.r2 });
    }
  }
  return out;
}

/** Whether a row adds up the rows above it, or is titled as doing so, between two columns. */
export function isTotalRow(ctl: SheetController, row: number, c1: number, c2: number): boolean {
  if (row < 1) return false;
  if (sums(ctl, row, c1, c2).length > 0) return true;
  for (let col = c1; col <= c2; col++) {
    const v = ctl.engine.getValue(ctl.activeSheetId, row, col);
    if (v === null || v === '') continue;
    return typeof v === 'string' && isTotalWord(v);
  }
  return false;
}

/** The first row a row of totals adds up, of the ranges that end right at `last`; null when it adds up none. */
export function totalledFrom(ctl: SheetController, row: number, last: number, c1: number, c2: number): number | null {
  const from = sums(ctl, row, c1, c2).flatMap((s) => (s.r2 === last ? [s.r1] : []));
  return from.length ? Math.min(...from) : null;
}

/** `range` without the rows of totals it ends with. */
export function withoutTotals(ctl: SheetController, range: Range): Range {
  const used = ctl.engine.usedRange(ctl.activeSheetId);
  if (!used) return range;
  let last = Math.min(range.r2, used.r2);
  const c2 = Math.min(range.c2, used.c2);
  while (last > range.r1 && isTotalRow(ctl, last, range.c1, c2)) last--;
  return last === Math.min(range.r2, used.r2) ? range : { ...range, r2: last };
}
