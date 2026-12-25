import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopTabsApi, WeldsuiteDesktopApi } from '@/types/weldsuite-desktop';

function shell(platform: string, tabs?: Partial<DesktopTabsApi>): void {
  window.weldsuiteDesktop = { isDesktop: true, platform, tabs } as unknown as WeldsuiteDesktopApi;
}

// The module keeps this tab's state, so every test gets a fresh one.
const load = () => import('./desktop-chrome');

describe('desktop chrome', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    delete window.weldsuiteDesktop;
    delete document.documentElement.dataset.desktop;
  });

  it('is the web look in a browser and in a shell without tabs', async () => {
    const { applyDesktopChrome, desktopChrome } = await load();
    applyDesktopChrome();
    expect(desktopChrome()).toBeNull();

    shell('win32');
    applyDesktopChrome();
    expect(desktopChrome()).toBeNull();
    expect(document.documentElement.dataset.desktop).toBeUndefined();
  });

  it.each([
    ['darwin', 'mac'],
    ['win32', 'windows'],
    ['linux', 'windows'],
  ])('marks the page on %s as %s', async (platform, look) => {
    shell(platform, {});
    const { applyDesktopChrome } = await load();
    applyDesktopChrome();
    expect(document.documentElement.dataset.desktop).toBe(look);
  });

  it('follows whether the tab is pinned', async () => {
    let report: (state: { pinned: boolean }) => void = () => undefined;
    shell('win32', {
      getState: () => Promise.resolve({ pinned: true }),
      onState: (listener) => {
        report = listener;
        return () => undefined;
      },
    });
    const { usePinnedTab } = await load();
    const { result } = renderHook(() => usePinnedTab());
    expect(result.current).toBe(false);
    await act(async () => undefined);
    expect(result.current).toBe(true);
    act(() => report({ pinned: false }));
    expect(result.current).toBe(false);
  });
});
