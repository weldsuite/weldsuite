import type { ConfirmPickInput, PickListItemRow } from '@weldsuite/app-api-client/domains/pick-lists';

/**
 * The picking screen's rules, kept apart from the screen so they can be tested.
 * They mirror the backend (`rust/modules/stash/src/picking.rs`): a line ends as
 * `picked`, `partial`, `short` or `skipped`, a pick list completes only when
 * every line has ended, and a pick is confirmed against the line's own codes.
 */

/** Line statuses the backend treats as finished (`TERMINAL_ITEM`). */
export const RESOLVED_LINE_STATUSES = ['picked', 'partial', 'short', 'skipped'] as const;

/** List statuses a pick list can still be picked in (`confirm` and `complete` refuse others). */
export const PICKABLE_LIST_STATUSES = ['pending', 'assigned', 'in_progress'] as const;

export type PickLine = PickListItemRow;

export function isLineResolved(line: Pick<PickLine, 'status'>): boolean {
  return (RESOLVED_LINE_STATUSES as readonly string[]).includes(line.status ?? 'pending');
}

export function isListPickable(status: string): boolean {
  return (PICKABLE_LIST_STATUSES as readonly string[]).includes(status);
}

/** A pending or assigned list has to be started before its first pick. */
export function needsStart(status: string): boolean {
  return status === 'pending' || status === 'assigned';
}

/** The backend's rule: complete is possible once no line is still open. */
export function canComplete(lines: readonly PickLine[]): boolean {
  return lines.every(isLineResolved);
}

export function openLines(lines: readonly PickLine[]): PickLine[] {
  return lines.filter((line) => !isLineResolved(line));
}

/** Walk order: by the backend's pick sequence, then by location. */
export function sortLines(lines: readonly PickLine[]): PickLine[] {
  return [...lines].sort((a, b) => {
    const bySequence = (a.pickSequence ?? Number.MAX_SAFE_INTEGER) - (b.pickSequence ?? Number.MAX_SAFE_INTEGER);
    if (bySequence !== 0) return bySequence;
    return (a.locationCode ?? '').localeCompare(b.locationCode ?? '');
  });
}

/** `normalizeScan` in the backend: trimmed and lower-cased. */
export function normalizeScan(value: string): string {
  return value.trim().toLowerCase();
}

export interface PickSummary {
  total: number;
  resolved: number;
  open: number;
}

export function summarize(lines: readonly PickLine[]): PickSummary {
  const resolved = lines.filter(isLineResolved).length;
  return { total: lines.length, resolved, open: lines.length - resolved };
}

/**
 * The body for confirming a line. The line's own SKU and location code stand
 * in for the product and location scan (what a tick or a short pick sends),
 * which the backend accepts as a match. A line with no SKU has no such code:
 * it can only be confirmed by scanning its barcode.
 */
export function buildConfirmInput(
  line: PickLine,
  quantity: number,
  options: { scanned?: string; short?: boolean } = {},
): ConfirmPickInput | null {
  const productBarcode = options.scanned?.trim() || line.sku?.trim();
  if (!productBarcode) return null;
  const locationBarcode = line.locationCode?.trim();
  return {
    quantity: Math.max(0, Math.min(Math.trunc(quantity), line.quantityRequired)),
    productBarcode,
    ...(locationBarcode ? { locationBarcode } : {}),
    ...(options.short ? { short: true } : {}),
  };
}

/** How many units the line still asks for beyond what has been counted. */
export function remaining(line: PickLine, counted: number): number {
  return Math.max(0, line.quantityRequired - counted);
}

/** The pick code (`SCAN_MISMATCH`, `INVALID_STATUS`, …) in `error.details.code` of an API error response. */
export function pickErrorCode(error: unknown): string | null {
  const body = (error as { body?: { error?: { details?: { code?: unknown } } } } | null)?.body;
  const code = body?.error?.details?.code;
  return typeof code === 'string' ? code : null;
}
