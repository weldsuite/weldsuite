import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const env = vi.hoisted(() => ({
  access: { isInstalled: true, isLoading: false },
  canRead: true,
  asked: [] as string[],
}));

vi.mock('@/hooks/use-app-access', () => ({ useAppAccess: () => env.access }));
vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (permission: string) => {
    env.asked.push(permission);
    return env.canRead;
  },
}));
vi.mock('@/components/route-pending-skeleton', () => ({ RoutePendingSkeleton: () => <p>loading</p> }));
vi.mock('@/contexts/breadcrumb-context', () => ({
  BreadcrumbProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/layout/app-header', () => ({ AppHeader: () => <header>header</header> }));
vi.mock('@/components/layout/module-content', () => ({
  ModuleContent: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

import WeldInsightsLayout from './layout';

function renderLayout() {
  return render(
    <I18nProvider initialLanguage="en">
      <WeldInsightsLayout>
        <p>dashboard</p>
      </WeldInsightsLayout>
    </I18nProvider>,
  );
}

beforeEach(() => {
  env.access = { isInstalled: true, isLoading: false };
  env.canRead = true;
  env.asked = [];
});

describe('WeldInsights layout', () => {
  it('renders the dashboard under the module header', () => {
    renderLayout();
    expect(screen.getByText('dashboard')).toBeTruthy();
    expect(screen.getByText('header')).toBeTruthy();
    expect(env.asked).toContain('weldinsights:dashboards:read');
  });

  it('shows the skeleton while the installed apps load', () => {
    env.access = { isInstalled: false, isLoading: true };
    renderLayout();
    expect(screen.getByText('loading')).toBeTruthy();
    expect(screen.queryByText('dashboard')).toBeNull();
  });

  it('is closed when the app is not installed', () => {
    env.access = { isInstalled: false, isLoading: false };
    renderLayout();
    expect(screen.queryByText('dashboard')).toBeNull();
    expect(screen.queryByText('header')).toBeNull();
  });

  it('is closed without the permission to read dashboards', () => {
    env.canRead = false;
    renderLayout();
    expect(screen.queryByText('dashboard')).toBeNull();
    expect(screen.queryByText('header')).toBeNull();
  });
});
