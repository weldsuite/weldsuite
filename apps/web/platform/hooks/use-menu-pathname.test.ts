import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const page = vi.hoisted(() => ({ routeId: '/weldcrm/tasks', pathname: '/weldcrm/tasks' as string | null }));
vi.mock('@tanstack/react-router', () => ({
  useMatches: ({ select }: { select: (matches: { routeId: string }[]) => boolean }) =>
    select([{ routeId: '__root__' }, { routeId: page.routeId }]),
}));
vi.mock('@/lib/router', () => ({ usePathname: () => page.pathname }));

import { useMenuPathname } from './use-menu-pathname';

const menuPathname = () => renderHook(() => useMenuPathname()).result.current;

describe('useMenuPathname', () => {
  beforeEach(() => {
    page.routeId = '/weldcrm/tasks';
    page.pathname = '/weldcrm/tasks';
  });

  it('is the open path on a page that exists', () => {
    expect(menuPathname()).toBe('/weldcrm/tasks');
  });

  it('is empty on a page that does not exist, so no menu item is active', () => {
    page.routeId = '/$';
    page.pathname = '/weldcrm/not-a-page';
    expect(menuPathname()).toBe('');
  });

  it('is empty without a path', () => {
    page.pathname = null;
    expect(menuPathname()).toBe('');
  });
});
