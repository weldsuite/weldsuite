import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { MODULE_CONFIGS } from '@/components/layout/module-sidebar-configs';
import { WELDMERGE_SECURITY_HREF, useWeldmergeSidebarItems } from './use-weldmerge-sidebar-items';

const state = vi.hoisted(() => ({ flag: true, pathname: '/weldmerge' }));
vi.mock('@/hooks/queries/use-feature-flags-queries', () => ({ useFeatureFlag: () => state.flag }));
vi.mock('@/lib/router', () => ({ usePathname: () => state.pathname }));

const groups = MODULE_CONFIGS.weldmerge!.getMenuItems(en);
const items = (enabled = true) =>
  renderHook(() => useWeldmergeSidebarItems(enabled)).result.current.adjust(groups).flatMap((group) => group.items);
const inbox = () => items().find((item) => item.href === '/weldmerge');

describe('useWeldmergeSidebarItems', () => {
  beforeEach(() => {
    state.flag = true;
    state.pathname = '/weldmerge';
  });

  it('lists Security only while its flag is on', () => {
    expect(items().some((item) => item.href === WELDMERGE_SECURITY_HREF)).toBe(true);
    state.flag = false;
    expect(items().some((item) => item.href === WELDMERGE_SECURITY_HREF)).toBe(false);
  });

  it('shows the inbox as open on the inbox only, not on a page that is not in the menu', () => {
    expect(inbox()?.isActive).toBe(true);
    state.flag = false;
    state.pathname = '/weldmerge/security';
    expect(inbox()?.isActive).toBe(false);
  });

  it('leaves the menu of another app alone', () => {
    expect(items(false)).toEqual(groups.flatMap((group) => group.items));
  });
});
