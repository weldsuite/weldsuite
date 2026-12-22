import { useCallback, useId, useLayoutEffect, useRef, type MouseEvent } from 'react';
import { idsInRange, preventShiftClickTextSelection, releaseMouseFocus } from '@/lib/range-selection';

interface ShiftRangeSelectOptions {
  /** Whether the row is ticked now. */
  isSelected: (id: string) => boolean;
  /** Ticks, or unticks, every row in `ids`. */
  setSelected: (ids: string[], selected: boolean) => void;
}

/** What a row's checkbox takes; see `useShiftRangeSelect`. */
export interface ShiftRangeCheckboxProps {
  'data-range-select': string;
  'data-range-id': string;
  onMouseDown: (event: MouseEvent) => void;
  onClick: (event: MouseEvent) => void;
}

/**
 * Shift-click range selection for a list whose page keeps the selection:
 * tick one row, hold Shift and tick another, and every row in between takes
 * the state the clicked row takes, as in a mail client.
 *
 * Spread `checkboxProps(id)` on each row's checkbox and keep its own
 * `onCheckedChange`; a checkbox with an `onClick` of its own calls
 * `onCheckboxClick(event, id)` from it instead. The rows are read in the order
 * the page shows them, so grouping, sorting and filters need no extra work.
 * On a Shift-click the hook cancels the click, so the checkbox does not
 * toggle the row a second time.
 */
export function useShiftRangeSelect({ isSelected, setSelected }: ShiftRangeSelectOptions) {
  const group = useId();
  // The row whose checkbox was clicked last: where a Shift-click range starts.
  const anchorRef = useRef<string | null>(null);
  const latestRef = useRef({ isSelected, setSelected });
  useLayoutEffect(() => {
    latestRef.current = { isSelected, setSelected };
  });

  const onCheckboxClick = useCallback(
    (event: MouseEvent, id: string) => {
      releaseMouseFocus(event);
      const anchor = anchorRef.current;
      anchorRef.current = id;
      if (!event.shiftKey) return;
      // A disabled checkbox (a row that cannot be picked) stays out of the range.
      const shownIds = Array.from(
        document.querySelectorAll<HTMLElement>(`[data-range-select="${CSS.escape(group)}"]:not(:disabled)`),
        (box) => box.dataset.rangeId ?? '',
      );
      const range = idsInRange(shownIds, anchor, id);
      if (!range) return;
      event.preventDefault();
      const { isSelected: isTicked, setSelected: setTicked } = latestRef.current;
      setTicked(range, !isTicked(id));
    },
    [group],
  );

  const checkboxProps = useCallback(
    (id: string): ShiftRangeCheckboxProps => ({
      'data-range-select': group,
      'data-range-id': id,
      onMouseDown: preventShiftClickTextSelection,
      onClick: (event) => onCheckboxClick(event, id),
    }),
    [group, onCheckboxClick],
  );

  return { checkboxProps, onCheckboxClick };
}
