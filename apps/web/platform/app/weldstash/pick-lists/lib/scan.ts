import type { ConfirmPickInput } from '@weldsuite/app-api-client/domains/pick-lists';
import { buildConfirmInput, normalizeScan, openLines, pickErrorCode, sortLines, type PickLine } from './picking';

/**
 * Applying one scan to the open lines of a pick list.
 *
 * The backend ends a line the moment it is confirmed, so counting units up
 * happens here and the line is sent once, when its count reaches the asked
 * quantity. The backend checks the code on that call (`SCAN_MISMATCH`).
 *
 * The screen only knows a line's SKU, not its barcode. A scan equal to a SKU
 * belongs to that line. Any other code is tried against the open lines in walk
 * order: a one-unit line is confirmed at once, so the backend answers
 * immediately; a line asking for more can only be checked when it completes,
 * so the scan counts on it unverified and is remembered as that line's code.
 */

export interface ScanState {
  /** Units counted so far, per line id. */
  counts: Readonly<Record<string, number>>;
  /** The code each line's units were counted with, per line id. */
  codes: Readonly<Record<string, string>>;
}

export type ScanOutcome =
  | { kind: 'empty' }
  | { kind: 'no-open-lines' }
  | { kind: 'no-match'; code: string }
  | { kind: 'counted'; line: PickLine; counted: number }
  | { kind: 'picked'; line: PickLine }
  | { kind: 'error'; error: unknown };

export interface ScanResult {
  outcome: ScanOutcome;
  state: ScanState;
}

export type ConfirmLine = (line: PickLine, input: ConfirmPickInput) => Promise<unknown>;

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));
}

/** `state` without anything counted on the line `id`: its units and the code they were counted with. */
export function forgetLine(state: ScanState, id: string): ScanState {
  return { counts: without(state.counts, id), codes: without(state.codes, id) };
}

export async function applyScan(
  lines: readonly PickLine[],
  scanned: string,
  state: ScanState,
  confirm: ConfirmLine,
): Promise<ScanResult> {
  const code = scanned.trim();
  if (!code) return { outcome: { kind: 'empty' }, state };
  const open = sortLines(openLines(lines));
  if (open.length === 0) return { outcome: { kind: 'no-open-lines' }, state };

  const wanted = normalizeScan(code);
  const bySku = (line: PickLine) => Boolean(line.sku) && normalizeScan(line.sku ?? '') === wanted;
  const learned = (line: PickLine) => {
    const known = state.codes[line.id];
    return known === undefined ? null : normalizeScan(known);
  };
  // Lines this code is already counted on, then SKU matches, then the rest;
  // a line counting another code is not a candidate for this one.
  const candidates = [
    ...open.filter((line) => learned(line) === wanted),
    ...open.filter((line) => learned(line) !== wanted && bySku(line)),
    ...open.filter((line) => learned(line) === null && !bySku(line)),
  ];

  let current = state;
  for (const line of candidates) {
    const counted = (current.counts[line.id] ?? 0) + 1;
    if (counted < line.quantityRequired) {
      return {
        outcome: { kind: 'counted', line, counted },
        state: {
          counts: { ...current.counts, [line.id]: counted },
          codes: { ...current.codes, [line.id]: code },
        },
      };
    }
    const input = buildConfirmInput(line, line.quantityRequired, { scanned: code });
    if (!input) continue;
    try {
      await confirm(line, input);
    } catch (error) {
      if (pickErrorCode(error) !== 'SCAN_MISMATCH') return { outcome: { kind: 'error', error }, state: current };
      // The backend knows this line by other codes: its count starts over.
      current = forgetLine(current, line.id);
      continue;
    }
    return { outcome: { kind: 'picked', line }, state: forgetLine(current, line.id) };
  }
  return { outcome: { kind: 'no-match', code }, state: current };
}
