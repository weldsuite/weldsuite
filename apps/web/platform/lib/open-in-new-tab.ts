import { useEffect } from 'react';
import { publicLink } from '@/lib/workspace-url-rewrite';

/**
 * Cmd/Ctrl-click and the middle mouse button on something that opens a page or
 * a record without being a link (a list row is a stretched button).
 *
 * `useRouter().push` and `useObjectPanel().open` ask `isNewTabClick()`, so
 * every row that uses one of them follows the browser's habit without passing
 * the event along. Real links never get here: the browser opens those.
 */
export function isNewTabClick(): boolean {
  const event = window.event;
  if (!(event instanceof MouseEvent) || event.type !== 'click') return false;
  if (!event.metaKey && !event.ctrlKey) return false;
  // A link that lets the browser do its work opens the tab itself.
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  return !link || event.defaultPrevented;
}

export function openInNewTab(path: string): void {
  window.open(publicLink(path), '_blank', 'noopener');
}

/** The click target over a whole row (`RowOverlayButton` and the like). */
const ROW_TARGET = '[data-row-overlay]';

function rowTarget(event: MouseEvent): Element | null {
  if (event.button !== 1 || !(event.target instanceof Element)) return null;
  return event.target.closest(ROW_TARGET);
}

/**
 * Turns a middle click on a row's click target into a Ctrl-click. Only there:
 * a middle click on any other button does nothing, as in every browser.
 */
export function useMiddleClickRows(): void {
  useEffect(() => {
    // Windows starts scrolling with the pointer on a middle button press.
    const onMouseDown = (event: MouseEvent) => {
      if (rowTarget(event)) event.preventDefault();
    };
    const onAuxClick = (event: MouseEvent) => {
      const target = rowTarget(event);
      if (!target || event.defaultPrevented) return;
      event.preventDefault();
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('auxclick', onAuxClick);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('auxclick', onAuxClick);
    };
  }, []);
}
