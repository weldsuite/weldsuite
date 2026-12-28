import { useLayoutEffect, useRef } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { MOTION_EASE, motionDisabled } from '@weldsuite/ui/lib/motion';

/**
 * Which page a route is, for the entrance below: its fixed path up to the
 * first param, three parts at most. What a param picks (the open conversation
 * beside an inbox's list, a project, one of its tabs) changes inside a page
 * that stays on screen, so it isn't a new page.
 */
export function pageOf(routePath: string): string {
  const parts = routePath.split('/').filter((part) => part && part !== 'preview');
  const firstParam = parts.findIndex((part) => part.startsWith('$'));
  return parts.slice(0, firstParam === -1 ? 3 : Math.min(firstParam, 3)).join('/');
}

/**
 * A new page rises into place as it is shown. It plays on what the router has
 * committed (the page or its skeleton), not on the click, so it never delays a
 * navigation or moves the page that is being left.
 */
export function usePageEntrance<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const page = useRouterState({ select: (state) => pageOf(state.matches.at(-1)?.fullPath ?? '') });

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
