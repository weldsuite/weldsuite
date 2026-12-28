import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MobileNavProvider, useMobileNav } from './mobile-nav-context';

type Groups = Parameters<ReturnType<typeof useMobileNav>['setModuleMenuItems']>[0];

const menu = (open: string, badge?: number): Groups =>
  [
    {
      group: 'Settings',
      items: ['Profile', 'Billing'].map((title) => ({ title, href: `/${title}`, isActive: title === open, badge })),
    },
  ] as unknown as Groups;

describe('MobileNavProvider', () => {
  it('moves the highlight to the page that is open', () => {
    const { result } = renderHook(() => useMobileNav(), { wrapper: MobileNavProvider });
    act(() => result.current.setModuleMenuItems(menu('Profile')));
    act(() => result.current.setModuleMenuItems(menu('Billing')));
    const active = result.current.moduleMenuItems[0].items.filter((item) => item.isActive);
    expect(active.map((item) => item.title)).toEqual(['Billing']);
  });

  it('keeps the same menu when nothing on screen changed', () => {
    const { result } = renderHook(() => useMobileNav(), { wrapper: MobileNavProvider });
    act(() => result.current.setModuleMenuItems(menu('Profile')));
    const before = result.current.moduleMenuItems;
    act(() => result.current.setModuleMenuItems(menu('Profile')));
    expect(result.current.moduleMenuItems).toBe(before);
  });
});
