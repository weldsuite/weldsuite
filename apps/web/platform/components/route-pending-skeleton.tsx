import { useMatch, useMatches, useRouter, type AnyRouteMatch } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import {
  AppHeaderSkeleton,
  DashboardPageSkeleton,
  KpiGridSkeleton,
  ScreenSkeleton,
  TableSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { cn } from '@weldsuite/ui/lib/utils';
import '@/lib/breadcrumbs/types';

/**
 * Screen skeletons, wired to the router.
 *
 * Every screen declares its own skeleton as its route's `pendingComponent`
 * (and renders the same one while its first data loads), so it appears in its
 * final shape while its code and data are on the way. This file is what makes
 * that work above the screen too:
 *
 * - `RoutePendingSkeleton` is the router's `defaultPendingComponent` and what
 *   a module layout shows while it checks access. It finds the screen being
 *   opened (the deepest matched route) and renders that screen's skeleton;
 *   when a whole module is still loading it adds the module header bar above
 *   it. A screen without a skeleton gets `GenericScreenSkeleton`.
 * - `MatchedScreenSkeleton` renders only the opened screen's skeleton, for a
 *   nested layout that draws its own chrome (a project header, a record's
 *   tabs) around it.
 *
 * Skeleton modules sit in the route tree, which every page load downloads:
 * they import only skeleton pieces (`@weldsuite/ui/components/screen-skeleton`,
 * `skeleton`, `cn` and other skeleton files), never a page's code.
 */

/** The opened screen's own `pendingComponent`, or `null` when it declares none. */
function useMatchedScreenSkeleton(): ComponentType | null {
  const router = useRouter();
  const matches = useMatches();
  const leaf = matches.at(-1);
  if (!leaf) return null;
  const component = router.routesById[leaf.routeId]?.options.pendingComponent as ComponentType | undefined;
  // The default itself (or a route that names it) would render forever.
  if (!component || component === RoutePendingSkeleton) return null;
  return component;
}

/** Whether the opened screen hides the module header (`staticData.breadcrumb.hideAll`). */
function hidesAppHeader(matches: AnyRouteMatch[]): boolean {
  return matches.some((match) => match.staticData?.breadcrumb?.hideAll);
}

/**
 * The opened screen's skeleton, for a layout that wraps it in its own chrome.
 * Falls back to `GenericScreenSkeleton`.
 */
export function MatchedScreenSkeleton() {
  const Screen = useMatchedScreenSkeleton();
  return Screen ? <Screen /> : <GenericScreenSkeleton />;
}

/**
 * The router's pending UI, and a module layout's loading state: the opened
 * screen's skeleton, below the module header bar when the module itself (a
 * route right under the root) is what is still loading.
 *
 * `contentClassName` is for a module whose layout pads its content: its own
 * module skeleton passes the same padding, so a screen skeleton drawn for that
 * padding sits where the screen will.
 */
export function RoutePendingSkeleton({ contentClassName }: Readonly<{ contentClassName?: string }> = {}) {
  const matches = useMatches();
  const current = useMatch({ strict: false });
  const leaf = matches.at(-1);
  const isModuleShell =
    current !== undefined &&
    leaf !== undefined &&
    current.routeId !== leaf.routeId &&
    matches[1]?.routeId === current.routeId &&
    !hidesAppHeader(matches);

  return (
    <ScreenSkeleton>
      {isModuleShell && <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />}
      {contentClassName ? (
        <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', contentClassName)}>
          <MatchedScreenSkeleton />
        </div>
      ) : (
        <MatchedScreenSkeleton />
      )}
    </ScreenSkeleton>
  );
}

/**
 * The skeleton of a screen that declares none: a title row, summary tiles and
 * a list, which reads as most overview and list screens.
 */
export function GenericScreenSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton>
        <KpiGridSkeleton />
        <div className="overflow-hidden rounded-lg border">
          <TableSkeleton columns={3} rows={8} header={false} />
        </div>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
