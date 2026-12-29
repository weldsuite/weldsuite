import * as React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useSettingsPageName } from './page-name';
import { SettingsLayoutClient } from './settings-layout-client';

const env = vi.hoisted(() => ({ pathname: '/settings/team', isPersonal: false, replace: vi.fn() }));

vi.mock('@/lib/router', () => {
  const router = { replace: env.replace };
  return { usePathname: () => env.pathname, useRouter: () => router };
});
vi.mock('@/hooks/use-personal-workspace', () => ({
  usePersonalWorkspace: () => ({ isPersonal: env.isPersonal, hasMembers: true, hasAi: true }),
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: {
      settings: { title: 'Settings', menu: {}, welddesk: {}, roles: { title: 'Roles' }, feedback: { title: 'Feedback' } },
      helpdesk: {
        teamsSettings: { title: 'Teams' },
        routing: { title: 'Routing' },
        assets: { settingsTitle: 'Asset register' },
      },
      weldbooksUs: { settingsPage: { tabs: { paymentRuns: 'Payment runs' } } },
      deskBi: { title: 'BI connector' },
    },
  }),
}));
vi.mock('@/components/breadcrumb-header', () => ({
  BreadcrumbHeader: ({ segments }: { segments: { label: string }[] }) => (
    <nav>{segments.map((segment) => segment.label).join(' > ')}</nav>
  ),
}));
// The real ModuleContent also mounts the object-panel and drawer hosts; only
// the `aside` slot matters here.
vi.mock('@/components/layout/module-content', () => ({
  ModuleContent: ({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) => (
    <div data-module-content="" data-testid="scroll-area">
      {children}
      <div data-testid="aside">{aside}</div>
    </div>
  ),
}));

function announce(isOpen: boolean, width: number) {
  window.dispatchEvent(new CustomEvent('member-detail-panel', { detail: { isOpen, width } }));
}

function spacer(): HTMLElement | null {
  return screen.getByTestId('aside').firstElementChild as HTMLElement | null;
}

describe('SettingsLayoutClient member drawer reservation', () => {
  it('makes room for the member drawer while it is open', () => {
    render(<SettingsLayoutClient>page</SettingsLayoutClient>);
    expect(spacer()).toBeNull();

    act(() => announce(true, 480));
    expect(spacer()?.style.width).toBe('480px');

    act(() => announce(false, 0));
    expect(spacer()).toBeNull();
  });

  it('catches a drawer that opens in the same commit as the layout', () => {
    function OpenDrawer() {
      React.useEffect(() => announce(true, 480), []);
      return null;
    }
    render(
      <SettingsLayoutClient>
        <OpenDrawer />
      </SettingsLayoutClient>,
    );
    expect(spacer()?.style.width).toBe('480px');
  });
});

describe('SettingsLayoutClient company pages', () => {
  afterEach(() => {
    env.pathname = '/settings/team';
    env.isPersonal = false;
    env.replace.mockClear();
  });

  it('sends private people from a company page to their profile', () => {
    env.pathname = '/settings/api-keys';
    env.isPersonal = true;
    render(<SettingsLayoutClient>page</SettingsLayoutClient>);
    expect(env.replace).toHaveBeenCalledWith('/settings');
    expect(screen.queryByText('page')).toBeNull();
  });

  it('shows it to a company, and private people their own pages', () => {
    env.pathname = '/settings/api-keys';
    const { unmount } = render(<SettingsLayoutClient>page</SettingsLayoutClient>);
    expect(screen.getByText('page')).toBeInTheDocument();
    unmount();
    env.pathname = '/settings/billing';
    env.isPersonal = true;
    render(<SettingsLayoutClient>page</SettingsLayoutClient>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(env.replace).not.toHaveBeenCalled();
  });
});

describe('SettingsLayoutClient page changes', () => {
  afterEach(() => {
    env.pathname = '/settings/team';
  });

  function RolePage({ name }: Readonly<{ name?: string }>) {
    useSettingsPageName('/settings/roles/role_1', name);
    return null;
  }

  it('names a role in the breadcrumb once it has loaded, and never shows its id', () => {
    env.pathname = '/settings/roles/role_1';
    const { rerender } = render(
      <SettingsLayoutClient>
        <RolePage />
      </SettingsLayoutClient>,
    );
    expect(screen.getByRole('navigation')).toHaveTextContent(/^Settings > Roles$/);

    rerender(
      <SettingsLayoutClient>
        <RolePage name="Bookkeeper" />
      </SettingsLayoutClient>,
    );
    expect(screen.getByRole('navigation')).toHaveTextContent(/^Settings > Roles > Bookkeeper$/);
  });

  it('opens the next page at its top', () => {
    const { rerender } = render(<SettingsLayoutClient>page</SettingsLayoutClient>);
    const area = screen.getByTestId('scroll-area');
    area.scrollTop = 400;
    rerender(<SettingsLayoutClient>same page, new data</SettingsLayoutClient>);
    expect(area.scrollTop).toBe(400);

    env.pathname = '/settings/billing';
    rerender(<SettingsLayoutClient>next page</SettingsLayoutClient>);
    expect(area.scrollTop).toBe(0);
  });
});
