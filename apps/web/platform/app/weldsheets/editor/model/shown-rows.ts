import type { AxisDims, Range } from '@weldsuite/sheets-engine';

/**
 * With a filter on, an edit of a block touches only the rows it shows, as in
 * Google Sheets and Excel: what a filter hides cannot be seen changing. Rows
 * hidden by hand are part of the block.
 */

/** The parts of `r` made of rows the filter shows: `r` itself when it hides none of them. */
export function shownRuns(rows: AxisDims, r: Range): Range[] {
  const hidden = rows.filteredIn(r.r1, r.r2);
  if (hidden.length === 0) return [r];
  const out: Range[] = [];
  let from = r.r1;
  for (const row of hidden) {
    if (row > from) out.push({ ...r, r1: from, r2: row - 1 });
    from = row + 1;
  }
  if (from <= r.r2) out.push({ ...r, r1: from });
  return out;
}

/** The rows from `r1` to `r2` the filter shows. */
export function shownRows(rows: AxisDims, r1: number, r2: number): number[] {
  const out: number[] = [];
  for (let row = r1; row <= r2; row++) if (!rows.isFiltered(row)) out.push(row);
  return out;
}

/** The first `count` rows from `top` on the filter shows: where pasted rows go. */
export function shownRowsFrom(rows: AxisDims, top: number, count: number): number[] {
  const out: number[] = [];
  let row = top;
  while (out.length < count) {
    if (!rows.isFiltered(row)) out.push(row);
    row++;
  }
  return out;
}
