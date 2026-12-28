import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { InstalledApp } from '@/lib/api/apps';
import { PreviewInstalledAppsProvider } from '@/contexts/preview-installed-apps-context';
import { AppSidebarClient } from './app-sidebar-client';

const state = vi.hoisted(() => ({
  savedOrder: null as string[] | null,
  isFromServer: true,
  agentOffered: true,
  setOrder: vi.fn(),
  push: vi.fn(),
  openTab: vi.fn(),
  pinnedTab: false,
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});

vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => '/weldcrm',
  useRouter: () => ({ push: state.push, prefetch: vi.fn() }),
}));

vi.mock('@/hooks/queries/use-ui-preference', () => ({
  useSidebarAppOrder: () => ({
    order: state.savedOrder,
    setOrder: state.setOrder,
    isLoaded: true,
    isFromServer: state.isFromServer,
  }),
}));

vi.mock('@/hooks/use-app-prefetch', () => ({
  useAppPrefetch: () => ({ prefetch: vi.fn(), cancel: vi.fn() }),
}));

vi.mock('@/app/weldapps/host/frame-store', () => ({ preloadWeldApp: vi.fn() }));

vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useBetaAppCodes: () => ({ data: new Set<string>() }),
  useCanManageApps: () => ({ data: true }),
}));

vi.mock('@/hooks/use-sidebar-badges', () => ({
  useAppRailBadges: () => () => undefined,
}));

vi.mock('@/lib/workspace-url-rewrite', () => ({
  useWorkspaceHref: () => (path: string) => path,
  publicLink: (path: string) => `https://app.test/w/acme${path}`,
}));

vi.mock('@/lib/desktop', () => ({ getDesktop: () => ({ tabs: { open: state.openTab } }) }));

vi.mock('@/lib/desktop-chrome', () => ({ usePinnedTab: () => state.pinnedTab }));

vi.mock('@/hooks/use-scroll-edge-fade', async () => {
  const { useRef } = await import('react');
  return { useScrollEdgeFade: () => useRef(null) };
});

vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isModuleOffered: (module: string) => (module === 'agent' ? state.agentOffered : true),
}));

function app(appCode: string, displayOrder: number): InstalledApp {
  return {
    id: appCode,
    workspaceId: '',
    appCode,
    name: appCode,
    status: 'active',
    installedAt: '',
    displayOrder,
    appType: 'system',
  };
}

const crm = app('weldcrm', 0);
const mail = app('weldmail', 1);
const chat = app('weldchat', 2);

/** The rail's apps top to bottom, by app code (Home and the App Store left out). */
function railCodes(): string[] {
  return Array.from(document.querySelectorAll('[data-testid="app-sidebar-apps"] [data-testid^="app-nav-"]')).map(
    (el) => (el.getAttribute('data-testid') ?? '').replace('app-nav-', ''),
  );
}

describe('AppSidebarClient', () => {
  beforeEach(() => {
    state.savedOrder = null;
    state.isFromServer = true;
    state.agentOffered = true;
    state.setOrder.mockReset();
    state.push.mockReset();
    state.openTab.mockReset();
    state.pinnedTab = false;
  });

  it('lists apps installed after WeldAgent below it', () => {
    state.savedOrder = ['weldcrm', 'weldmail', 'weldagent'];
    render(<AppSidebarClient installedApps={[crm, mail, chat]} appsLoaded />);

    expect(railCodes()).toEqual(['weldcrm', 'weldmail', 'weldagent', 'weldchat']);
    expect(state.setOrder).not.toHaveBeenCalled();
  });

  it('saves WeldAgent’s slot once, the first time the rail shows it', () => {
    const { rerender } = render(<AppSidebarClient installedApps={[crm, mail]} appsLoaded />);

    expect(state.setOrder).toHaveBeenCalledTimes(1);
    expect(state.setOrder).toHaveBeenCalledWith(['weldcrm', 'weldmail', 'weldagent']);
    expect(railCodes()).toEqual(['weldcrm', 'weldmail', 'weldagent']);

    rerender(<AppSidebarClient installedApps={[crm, mail, chat]} appsLoaded />);
    expect(state.setOrder).toHaveBeenCalledTimes(1);
  });

  it('adds WeldAgent to an order saved before it was in the rail', () => {
    state.savedOrder = ['weldmail', 'weldcrm'];
    render(<AppSidebarClient installedApps={[crm, mail]} appsLoaded />);

    expect(state.setOrder).toHaveBeenCalledWith(['weldmail', 'weldcrm', 'weldagent']);
  });

  it('waits for the server’s copy of the order', () => {
    state.isFromServer = false;
    state.savedOrder = ['weldmail', 'weldcrm'];
    const { rerender } = render(<AppSidebarClient installedApps={[crm, mail]} appsLoaded />);
    expect(state.setOrder).not.toHaveBeenCalled();

    // The server's copy has WeldAgent already (dragged on another device).
    state.isFromServer = true;
    state.savedOrder = ['weldagent', 'weldmail', 'weldcrm'];
    rerender(<AppSidebarClient installedApps={[crm, mail]} appsLoaded />);
    expect(state.setOrder).not.toHaveBeenCalled();
  });

  it('waits for the installed apps', () => {
    const { rerender } = render(<AppSidebarClient installedApps={[]} appsLoaded={false} />);
    expect(state.setOrder).not.toHaveBeenCalled();

    rerender(<AppSidebarClient installedApps={[crm, mail]} appsLoaded />);
    expect(state.setOrder).toHaveBeenCalledWith(['weldcrm', 'weldmail', 'weldagent']);
  });

  it('saves nothing when the edition has no agent module', () => {
    state.agentOffered = false;
    render(<AppSidebarClient installedApps={[crm, mail]} appsLoaded />);

    expect(railCodes()).toEqual(['weldcrm', 'weldmail']);
    expect(state.setOrder).not.toHaveBeenCalled();
  });

  it('opens an app in the tab it is clicked in', () => {
    render(<AppSidebarClient installedApps={[crm, mail]} appsLoaded />);
    fireEvent.click(screen.getByTestId('app-nav-weldmail'));

    expect(state.push).toHaveBeenCalledWith('/weldmail');
    expect(state.openTab).not.toHaveBeenCalled();
  });

  it('opens another app in a tab of its own from a pinned tab of the desktop app', () => {
    state.pinnedTab = true;
    render(<AppSidebarClient installedApps={[crm, mail]} appsLoaded />);

    fireEvent.click(screen.getByTestId('app-nav-weldmail'));
    expect(state.openTab).toHaveBeenCalledWith('https://app.test/w/acme/weldmail');
    expect(state.push).not.toHaveBeenCalled();

    // Its own app stays in it.
    fireEvent.click(screen.getByTestId('app-nav-weldcrm'));
    expect(state.push).toHaveBeenCalledWith('/weldcrm');
    expect(state.openTab).toHaveBeenCalledTimes(1);
  });

  it('saves nothing in the help-docs preview shells', () => {
    render(
      <PreviewInstalledAppsProvider apps={[crm, mail]}>
        <AppSidebarClient installedApps={[crm, mail]} appsLoaded />
      </PreviewInstalledAppsProvider>,
    );

    expect(state.setOrder).not.toHaveBeenCalled();
  });

  it('marks the open app and brings its icon into view', () => {
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      render(<AppSidebarClient installedApps={[mail, crm]} appsLoaded />);
      expect(screen.getByTestId('app-nav-weldcrm')).toHaveAttribute('aria-current', 'page');
      expect(screen.getByTestId('app-nav-weldmail')).not.toHaveAttribute('aria-current');
      expect(scrolled).toEqual([screen.getByTestId('app-nav-weldcrm')]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('says when the apps could not be loaded and tries again', () => {
    const onRetryApps = vi.fn();
    render(<AppSidebarClient installedApps={[]} onRetryApps={onRetryApps} />);

    fireEvent.click(screen.getByRole('button', { name: /could not be loaded/ }));
    expect(onRetryApps).toHaveBeenCalledTimes(1);
  });
});
