import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { MODULE_CONFIGS } from '@/components/layout/module-sidebar-configs';
import { useCommerceSidebarItems } from './use-commerce-sidebar-items';

const state = vi.hoisted(() => ({ granted: ['orders:read'], waiting: undefined as number | undefined, asked: vi.fn() }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => state.granted.includes(key) }));
vi.mock('@/hooks/queries/use-commerce-assistant-queries', () => ({
  useOrderNowCounts: (enabled: boolean) => {
    state.asked(enabled);
    return { data: state.waiting === undefined ? undefined : { open: 200, waiting: state.waiting } };
  },
}));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en }) }));

const groups = MODULE_CONFIGS.weldcommerce!.getMenuItems(en);
const adjusted = (enabled = true) => renderHook(() => useCommerceSidebarItems(enabled)).result.current.adjust(groups);
const badges = () =>
  adjusted()
    .flatMap((group) => group.items)
    .filter((item) => item.badge !== undefined)
    .map(({ href, badge, badgeLabel }) => ({ href, badge, badgeLabel }));

describe('useCommerceSidebarItems', () => {
  beforeEach(() => {
    state.granted = ['orders:read'];
    state.waiting = undefined;
    state.asked.mockClear();
  });

  it('says how many orders wait, next to Orders only', () => {
    state.waiting = 3;
    expect(badges()).toEqual([{ href: '/weldcommerce/orders', badge: '3', badgeLabel: '3 orders wait for you' }]);
    state.waiting = 1;
    expect(badges()).toEqual([{ href: '/weldcommerce/orders', badge: '1', badgeLabel: '1 order waits for you' }]);
  });

  it('shows no more than 99+, and says the whole number aloud', () => {
    state.waiting = 99;
    expect(badges()[0]?.badge).toBe('99');
    state.waiting = 120;
    expect(badges()[0]).toMatchObject({ badge: '99+', badgeLabel: '120 orders wait for you' });
  });

  it('leaves the menu as it is when nothing waits or the count is not in yet', () => {
    expect(adjusted()).toBe(groups);
    state.waiting = 0;
    expect(adjusted()).toBe(groups);
  });

  it("asks for the count in WeldCommerce, and only for who may read orders", () => {
    adjusted();
    expect(state.asked).toHaveBeenLastCalledWith(true);
    state.granted = [];
    adjusted();
    expect(state.asked).toHaveBeenLastCalledWith(false);
  });

  it('leaves the menu of another app alone', () => {
    state.waiting = 3;
    expect(adjusted(false)).toBe(groups);
    expect(state.asked).toHaveBeenLastCalledWith(false);
  });
});
