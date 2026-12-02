import { useLayoutEffect, type RefObject } from 'react';

/** The attribute each message in the thread view carries, holding its id. */
const THREAD_MESSAGE_ATTR = 'data-thread-message';

const TAKE_OVER_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Opens a conversation on the message that was clicked instead of the top of
 * the thread (Gmail): that message is scrolled to the top of the pane.
 *
 * The earlier messages load after the clicked one and land above it, and
 * message bodies grow as they render, so the message is kept there while the
 * pane's content changes, until the reader scrolls, clicks or types in it.
 */
export function useOpenAtMessage(areaRef: RefObject<HTMLElement | null>, messageId: string) {
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) return;

    const pin = () => {
      const target = area.querySelector<HTMLElement>(`[${THREAD_MESSAGE_ATTR}="${CSS.escape(messageId)}"]`);
      if (!target) return;
      area.scrollTop += target.getBoundingClientRect().top - area.getBoundingClientRect().top;
    };

    const resizes = new ResizeObserver(pin);
    const watchChildren = () => {
      resizes.disconnect();
      for (const child of Array.from(area.children)) resizes.observe(child);
    };
    const children = new MutationObserver(() => {
      watchChildren();
      pin();
    });

    const release = () => {
      resizes.disconnect();
      children.disconnect();
      for (const type of TAKE_OVER_EVENTS) area.removeEventListener(type, release);
    };

    watchChildren();
    children.observe(area, { childList: true });
    for (const type of TAKE_OVER_EVENTS) area.addEventListener(type, release, { passive: true });
    pin();

    return release;
  }, [areaRef, messageId]);
}
