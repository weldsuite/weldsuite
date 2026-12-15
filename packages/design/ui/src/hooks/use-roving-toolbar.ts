import { useEffect, useRef } from 'react';

const ITEMS = 'button:not([disabled]), [role="button"]:not([aria-disabled="true"])';

/**
 * Makes an element with `role="toolbar"` one tab stop: Tab enters it on the
 * last-used control, the arrow keys (reversed right-to-left), Home and End move
 * between its buttons, and Tab leaves it. Attach the returned ref to the toolbar.
 *
 * Script, not the `focusgroup` attribute: Chrome 156 exposes
 * `HTMLElement.focusGroup` but doesn't move focus on the arrow keys yet, so
 * feature detection can't tell whether the attribute would work.
 */
export function useRovingToolbar<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    const bar = ref.current;
    if (!bar) return undefined;

    const items = () => Array.from(bar.querySelectorAll<HTMLElement>(ITEMS));
    const activate = (target: HTMLElement | undefined) => {
      const all = items();
      const active = target && all.includes(target) ? target : all[0];
      all.forEach((item) => {
        item.tabIndex = item === active ? 0 : -1;
      });
    };
    activate(undefined);

    const onFocusIn = (event: FocusEvent) => activate(event.target as HTMLElement);
    const onKeyDown = (event: KeyboardEvent) => {
      const all = items();
      const index = all.indexOf(document.activeElement as HTMLElement);
      if (index === -1) return;
      const rtl = getComputedStyle(bar).direction === 'rtl';
      const step: Record<string, number> = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 };
      let next: number | null = null;
      if (event.key in step) next = (index + step[event.key] + all.length) % all.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = all.length - 1;
      if (next === null) return;
      event.preventDefault();
      all[next].focus();
    };
    // Buttons added later (a toggled control) join the roving order.
    const observer = new MutationObserver(() => activate(items().find((item) => item.tabIndex === 0)));
    observer.observe(bar, { childList: true, subtree: true });

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      observer.disconnect();
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return ref;
}
