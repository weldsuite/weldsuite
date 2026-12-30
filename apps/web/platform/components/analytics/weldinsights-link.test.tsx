import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { PermissionProvider } from '@weldsuite/permissions/react';

vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const installed = vi.hoisted(() => ({ codes: [] as string[], loading: false }));
const store = vi.hoisted(() => ({ isListed: undefined as boolean | undefined }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  isListedInStore: (app: { isListed?: boolean }) => app.isListed !== false,
  useAvailableApps: () => ({ data: [{ code: 'weldinsights', isListed: store.isListed }] }),
}));
vi.mock('@/hooks/use-installed-apps', () => ({
  useInstalledApps: () => ({
    isLoading: installed.loading,
    data: installed.loading ? undefined : installed.codes.map((appCode) => ({ appCode, status: 'active' })),
  }),
}));

import { WeldInsightsLink } from './weldinsights-link';

function renderLink(permissions: string[]) {
  return render(
    <I18nProvider initialLanguage="en">
      <PermissionProvider permissions={permissions} role="MEMBER" app="weldcrm" enforceApp>
        <WeldInsightsLink />
      </PermissionProvider>
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  installed.codes = [];
  installed.loading = false;
  store.isListed = undefined;
});

describe('WeldInsightsLink', () => {
  it('points to the App Store page while WeldInsights is not installed', () => {
    renderLink([]);
    const link = screen.getByRole('link', { name: "See every app's numbers in WeldInsights" });
    expect(link.getAttribute('href')).toBe('/appstore/weldinsights');
  });

  it('says nothing to private people, whose App Store does not have it', () => {
    store.isListed = false;
    const { container } = renderLink([]);
    expect(container.textContent).toBe('');
  });

  it('opens the overview once it is installed', () => {
    installed.codes = ['weldinsights'];
    renderLink(['weldinsights:dashboards:read']);
    const link = screen.getByRole('link', { name: 'Open WeldInsights' });
    expect(link.getAttribute('href')).toBe('/weldinsights/overview');
  });

  it('says nothing to a member who may not open an installed WeldInsights, or while loading', () => {
    installed.codes = ['weldinsights'];
    const { container } = renderLink([]);
    expect(container.textContent).toBe('');
    cleanup();
    installed.loading = true;
    const loading = renderLink([]);
    expect(loading.container.textContent).toBe('');
  });
});
