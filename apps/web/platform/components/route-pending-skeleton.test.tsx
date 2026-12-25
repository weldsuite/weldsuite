import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { RoutePendingSkeleton } from './route-pending-skeleton';
import '@/lib/breadcrumbs/types';

const never = () => new Promise<never>(() => {});

function LeafSkeleton() {
  return <div data-testid="leaf-skeleton" />;
}

interface Setup {
  /** The module layout route never finishes loading. */
  moduleLoading?: boolean;
  /** The screen route never finishes loading. */
  screenLoading?: boolean;
  /** The screen declares its own skeleton. */
  screenSkeleton?: boolean;
  /** The module layout renders `RoutePendingSkeleton` itself (its access check). */
  layoutGate?: boolean;
  /** The screen hides the module header (`staticData.breadcrumb.hideAll`). */
  hideAll?: boolean;
}

function setup({ moduleLoading, screenLoading, screenSkeleton = true, layoutGate, hideAll }: Setup) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const module = createRoute({
    getParentRoute: () => root,
    path: '/crm',
    loader: moduleLoading ? never : undefined,
    component: () => (layoutGate ? <RoutePendingSkeleton /> : <div data-testid="module-layout"><Outlet /></div>),
  });
  const screenRoute = createRoute({
    getParentRoute: () => module,
    path: '/tasks',
    loader: screenLoading ? never : undefined,
    staticData: hideAll ? { breadcrumb: { hideAll: true } } : undefined,
    pendingComponent: screenSkeleton ? LeafSkeleton : undefined,
    component: () => <p>tasks</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([module.addChildren([screenRoute])]),
    history: createMemoryHistory({ initialEntries: ['/crm/tasks'] }),
    defaultPendingComponent: RoutePendingSkeleton,
    defaultPendingMs: 0,
    defaultPendingMinMs: 0,
  });
  return render(<RouterProvider router={router} />);
}

/** `AppHeaderSkeleton`: the module header bar. */
const moduleHeader = (container: HTMLElement) => container.querySelector('[class*="--app-header-height"]');

describe('RoutePendingSkeleton', () => {
  it('shows the opened screen’s skeleton under the module header while the module loads', async () => {
    const { container } = setup({ moduleLoading: true });
    expect(await screen.findByTestId('leaf-skeleton')).toBeTruthy();
    expect(moduleHeader(container)).not.toBeNull();
  });

  it('shows the same while the module layout checks access', async () => {
    const { container } = setup({ layoutGate: true });
    expect(await screen.findByTestId('leaf-skeleton')).toBeTruthy();
    expect(moduleHeader(container)).not.toBeNull();
  });

  it('leaves out the module header for a screen that hides it', async () => {
    const { container } = setup({ moduleLoading: true, hideAll: true });
    expect(await screen.findByTestId('leaf-skeleton')).toBeTruthy();
    expect(moduleHeader(container)).toBeNull();
  });

  it('shows only the screen’s skeleton inside a loaded module', async () => {
    const { container } = setup({ screenLoading: true });
    expect(await screen.findByTestId('module-layout')).toBeTruthy();
    expect(screen.getByTestId('leaf-skeleton')).toBeTruthy();
    expect(moduleHeader(container)).toBeNull();
  });

  it('falls back to the generic skeleton for a screen without one', async () => {
    const { container } = setup({ screenLoading: true, screenSkeleton: false });
    expect(await screen.findByTestId('module-layout')).toBeTruthy();
    expect(screen.queryByTestId('leaf-skeleton')).toBeNull();
    expect(container.querySelector('[data-slot="screen-skeleton"]')).not.toBeNull();
  });

  it('hides the placeholders from assistive technology and announces loading once', async () => {
    const { container } = setup({ moduleLoading: true });
    await screen.findByTestId('leaf-skeleton');
    expect(container.querySelector('[data-slot="screen-skeleton"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelectorAll('output')).toHaveLength(1);
  });
});
