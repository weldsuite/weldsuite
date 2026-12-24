import { useCallback, useEffect, useMemo, useRef } from 'react';

/** How long a finger rests on an item before that selects it: the browsers' own long press. */
const LONG_PRESS_MS = 500;
/** How far it may slip meanwhile; further is a scroll. */
const SLIP_PX = 10;

/**
 * Tapping and holding the items of a list. A finger has no double-click and no
 * Ctrl, so on a touch screen a tap opens an item and holding it selects it;
 * while something is selected, a tap adds or removes an item.
 */
export function useTouchItems() {
  /** The last pointer that went down was a finger. */
  const isTouchRef = useRef(false);
  /** The finger on the screen already selected its item: letting go must not open it as well. */
  const heldRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0 });
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const cancel = useCallback(() => clearTimeout(timerRef.current), []);
  useEffect(() => cancel, [cancel]);

  /** The finger was held long enough: `onHold` selects the item, once per press. */
  const hold = useCallback(
    (onHold: () => void) => {
      cancel();
      if (heldRef.current) return;
      heldRef.current = true;
      onHold();
    },
    [cancel],
  );

  /** Handlers for one item; `onHold` selects it. */
  const touchProps = useCallback(
    (onHold: () => void) => ({
      onPointerDown: (e: React.PointerEvent) => {
        cancel();
        isTouchRef.current = e.pointerType === 'touch';
        heldRef.current = false;
        // A finger on the ⋮ button, or in the menu it opened, isn't on the item.
        const target = e.target as Element;
        if (!isTouchRef.current || !e.currentTarget.contains(target) || target.closest('button')) return;
        startRef.current = { x: e.clientX, y: e.clientY };
        timerRef.current = setTimeout(() => hold(onHold), LONG_PRESS_MS);
      },
      onPointerMove: (e: React.PointerEvent) => {
        const { x, y } = startRef.current;
        if (Math.hypot(e.clientX - x, e.clientY - y) > SLIP_PX) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
    }),
    [cancel, hold],
  );

  return useMemo(() => ({ isTouchRef, heldRef, hold, touchProps }), [hold, touchProps]);
}
