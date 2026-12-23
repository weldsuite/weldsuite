/**
 * Shift-click range selection for lists with a checkbox per row, as in a mail
 * client: tick one row, hold Shift and tick another, and every row in between
 * takes the state the clicked row takes.
 */

/** The ids from `fromId` to `toId` in list order, both ends included; null when either is not in the list. */
export function idsInRange(orderedIds: readonly string[], fromId: string | null, toId: string): string[] | null {
  if (fromId === null) return null;
  const from = orderedIds.indexOf(fromId);
  const to = orderedIds.indexOf(toId);
  if (from === -1 || to === -1) return null;
  return orderedIds.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** `selected` with every id in `ids` ticked, or unticked; the same set when that changes nothing. */
export function withRangeSelected<S extends ReadonlySet<string>>(
  selected: S,
  ids: readonly string[],
  select: boolean,
): S | Set<string> {
  if (ids.every((id) => selected.has(id) === select)) return selected;
  const next = new Set(selected);
  for (const id of ids) {
    if (select) next.add(id);
    else next.delete(id);
  }
  return next;
}

/**
 * For a row checkbox's onClick: a mouse click leaves no focus on the box.
 * Otherwise pressing Shift for a range click draws the browser's keyboard
 * focus ring around the box clicked before. A click from the keyboard (Space,
 * whose `detail` is 0) keeps its focus and ring.
 */
export function releaseMouseFocus(event: { detail: number; currentTarget: EventTarget }): void {
  if (event.detail > 0 && event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
}

/**
 * onMouseDown for a row checkbox: a Shift-click would otherwise also select
 * the page's text from the last click to this one.
 */
export function preventShiftClickTextSelection(event: { shiftKey: boolean; preventDefault: () => void }): void {
  if (event.shiftKey) event.preventDefault();
}

/**
 * The same for the label around a row checkbox, as its `ref`: a label is no
 * control, so it takes no mouse handler of its own.
 */
export function shiftClickLabel(label: HTMLLabelElement | null): (() => void) | undefined {
  label?.addEventListener('mousedown', preventShiftClickTextSelection);
  return () => label?.removeEventListener('mousedown', preventShiftClickTextSelection);
}
