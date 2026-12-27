/**
 * An empty live block shows its picker to everyone editing the page, but only
 * the person who just inserted it should get the caret in its search field.
 */

const INSERT_WINDOW_MS = 1000;
let insertedAt = Number.NEGATIVE_INFINITY;

/** Called right before this person inserts or reopens a block. */
export function focusNextPicker(): void {
  insertedAt = performance.now();
}

export function pickerWantsFocus(): boolean {
  return performance.now() - insertedAt < INSERT_WINDOW_MS;
}
