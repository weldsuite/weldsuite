import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NewTabPage from './page';

const state = vi.hoisted(() => ({
  installedApps: undefined as unknown[] | undefined,
  desktop: null as unknown,
  openPalette: vi.fn(),
  reopen: vi.fn(() => Promise.resolve(true)),
}));

vi.mock('@/lib/desktop', () => ({ getDesktop: () => state.desktop }));
vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isModuleOffered: () => false,
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: () => ({ data: state.installedApps }) }));
vi.mock('@/hooks/queries/use-ui-preference', () => ({ useSidebarAppOrder: () => ({ order: ['weldmail', 'weldcrm'] }) }));
vi.mock('@/components/app-sidebar-client', () => ({ SidebarAppIcon: () => null }));
vi.mock('@/components/breadcrumb-header', () => ({ BreadcrumbHeader: () => null }));
vi.mock('@/components/layout/module-content', () => ({ ModuleContent: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/components/layout/command-palette', () => ({
  CommandPaletteTrigger: () => <button type="button">Search</button>,
  openCommandPalette: state.openPalette,
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const format = (template: string, params: Record<string, unknown>) =>
    template.replace(/\{(\w+)\}/g, (_match, key: string) => String(params[key]));
  return { useI18n: () => ({ t: en, format }) };
});

const app = (appCode: string, name: string) => ({ id: appCode, appCode, name, status: 'active', appType: 'system', displayOrder: 0 });

describe('NewTabPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.installedApps = [app('weldcrm', 'WeldCRM'), app('weldmail', 'WeldMail')];
    state.desktop = null;
  });

  it('shows its skeleton until the apps are there', () => {
    state.installedApps = undefined;
    const { container } = render(<NewTabPage />);
    expect(container.querySelector('[data-slot="screen-skeleton"]')).toBeTruthy();
  });

  it('lists the apps in the order of the rail', () => {
    render(<NewTabPage />);
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['WeldMail', 'WeldCRM']);
    expect(screen.queryByText('Recently closed')).toBeNull();
  });

  it('is ready to type in, and typing goes on in the search', () => {
    render(<NewTabPage />);
    const search = screen.getByRole('button', { name: 'Search' });
    expect(search).toHaveFocus();
    fireEvent.keyDown(search, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(search, { key: 'Tab' });
    expect(state.openPalette).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: 'p' });
    expect(state.openPalette).toHaveBeenCalledWith('p');
  });

  it('reopens a tab that was closed', async () => {
    const closed = [
      { url: 'https://app.test/a', title: 'People', icon: null },
      { url: 'https://app.test/b', title: 'Invoices', icon: null },
    ];
    state.desktop = { tabs: { recentlyClosed: () => Promise.resolve(closed), reopenClosed: state.reopen } };
    render(<NewTabPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen Invoices' }));
    expect(state.reopen).toHaveBeenCalledWith(1);
  });
});
