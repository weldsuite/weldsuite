import { useLayoutEffect, useRef } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { MOTION_EASE, motionDisabled } from '@weldsuite/ui/lib/motion';

/**
 * Which page a path is, for the entrance below: its app, section and record.
 * Deeper parts are tabs of that record, whose header stays where it is.
 */
export function pageOf(pathname: string): string {
  return pathname
    .split('/')
    .filter((part) => part && part !== 'preview')
    .slice(0, 3)
    .join('/');
}

/**
 * A new page rises into place as it is shown. It plays on what the router has
 * committed (the page or its skeleton), not on the click, so it never delays a
 * navigation or moves the page that is being left.
 */
export function usePageEntrance<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const page = useRouterState({ select: (state) => pageOf(state.matches.at(-1)?.pathname ?? '') });

  useLayoutEffect(() => {
    if (motionDisabled()) return;
    const animation = ref.current?.animate(
      [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: 240, easing: MOTION_EASE },
    );
    return () => animation?.cancel();
  }, [page]);

  return ref;
}
