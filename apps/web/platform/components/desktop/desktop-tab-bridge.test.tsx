import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopTabBridge } from './desktop-tab-bridge';

const page = vi.hoisted(() => ({
  pathname: '/weldcrm/people',
  activeRef: 'acme' as string | null,
  installedApps: undefined as Array<{ appCode: string; name: string; icon?: string }> | undefined,
  unread: {} as Record<string, number>,
  push: vi.fn(),
}));

const tabs = vi.hoisted(() => ({
  update: vi.fn(),
  pinDefaults: vi.fn(() => Promise.resolve(true)),
  onNavigate: vi.fn((_listener: (path: string) => void) => () => undefined),
}));

const shell = vi.hoisted(() => ({ api: null as { tabs?: unknown; browser?: unknown } | null }));

vi.mock('@/lib/desktop', () => ({ getDesktop: () => shell.api }));
vi.mock('@/lib/router', () => ({ usePathname: () => page.pathname, useRouter: () => page }));
vi.mock('@/lib/apps/app-icon-png', () => ({ appIconPng: (logo: string) => Promise.resolve(`png:${logo}`) }));
vi.mock('@/lib/apps/app-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/apps/app-registry')>()),
  getAppLogo: (app: string) => (app.startsWith('weld') ? `/${app}.svg` : null),
}));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: () => ({ data: page.installedApps }) }));
vi.mock('@/hooks/use-sidebar-badges', () => ({ useAppRailBadges: () => (code: string) => page.unread[code] }));
vi.mock('@/lib/workspace-url-rewrite', () => ({
  publicLink: (path: string) => `https://app.test/w/acme${path}`,
  useWorkspaceUrlState: () => ({ activeRef: page.activeRef }),
}));

describe('DesktopTabBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shell.api = { tabs };
    page.pathname = '/weldcrm/people';
    page.activeRef = 'acme';
    page.installedApps = undefined;
    page.unread = {};
  });

  it('does nothing in a browser or in a shell without tabs', () => {
    shell.api = null;
    render(<DesktopTabBridge />);
    shell.api = {};
    render(<DesktopTabBridge />);
    expect(tabs.update).not.toHaveBeenCalled();
  });

  it('reports the app, what is unread and where a new tab opens', async () => {
    page.unread = { weldmail: 3, weldchat: 0 };
    render(<DesktopTabBridge />);

    // The icon is still being drawn, so it is left open instead of taken away.
    expect(tabs.update.mock.calls[0]).toEqual([
      { app: 'weldcrm', icon: undefined, railWidth: 0, unreadApps: ['weldmail'], newTabUrl: 'https://app.test/w/acme/new-tab' },
    ]);
    await waitFor(() => expect(tabs.update).toHaveBeenLastCalledWith(expect.objectContaining({ icon: 'png:/weldcrm.svg' })));
  });

  it('names the panel for a website once the shell has one and the workspace is known', () => {
    shell.api = { tabs, browser: {} };
    render(<DesktopTabBridge />);
    expect(tabs.update).toHaveBeenLastCalledWith(expect.objectContaining({ panelUrl: 'https://app.test/w/acme/browser-panel' }));

    tabs.update.mockClear();
    page.activeRef = null;
    render(<DesktopTabBridge />);
    expect(tabs.update.mock.lastCall?.[0]).not.toHaveProperty('panelUrl');
  });

  it('gives a page of no app no icon', () => {
    page.pathname = '/new-tab';
    render(<DesktopTabBridge />);
    expect(tabs.update).toHaveBeenLastCalledWith(expect.objectContaining({ icon: null }));
  });

  it('offers Mail and Chat to pin, as far as the workspace has them', async () => {
    page.installedApps = [
      { appCode: 'weldcrm', name: 'WeldCRM' },
      { appCode: 'weldmail', name: 'WeldMail' },
    ];
    render(<DesktopTabBridge />);
    await waitFor(() => expect(tabs.pinDefaults).toHaveBeenCalledTimes(1));
    expect(tabs.pinDefaults).toHaveBeenCalledWith([
      { url: 'https://app.test/w/acme/weldmail', title: 'WeldMail', icon: 'png:/weldmail.svg', app: 'weldmail' },
    ]);
  });

  it('goes where the shell sends the page', () => {
    render(<DesktopTabBridge />);
    tabs.onNavigate.mock.calls[0]?.[0]('/settings');
    expect(page.push).toHaveBeenCalledWith('/settings');
  });
});
