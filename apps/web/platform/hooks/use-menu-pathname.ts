import { useMatches } from '@tanstack/react-router';
import { usePathname } from '@/lib/router';

/** The catch-all route (`src/routes/$.tsx`): no page has this address. */
const NOT_FOUND_ROUTE_ID = '/$';

/** Whether no page has the open address. */
export function useIsNotFoundRoute(): boolean {
  return useMatches({ select: (matches) => matches.some((match) => match.routeId === NOT_FOUND_ROUTE_ID) });
}

/**
 * The path a menu matches its items against. Empty on a page that does not
 * exist, so no item claims it: `/weldcrm/not-a-page` is not My Tasks.
 */
export function useMenuPathname(): string {
  const pathname = usePathname();
  return useIsNotFoundRoute() ? '' : (pathname ?? '');
}
