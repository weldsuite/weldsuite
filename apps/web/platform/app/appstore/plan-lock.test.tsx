import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { AvailableApp } from '@/hooks/queries/use-settings-queries';

vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useBetaAppCodes: () => ({ data: new Set<string>() }),
  useInstallApp: () => ({ mutateAsync: vi.fn() }),
  useUninstallApp: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/components/partner/use-app-licence', () => ({
  useAppLicence: () => ({ isUnlicensed: () => false, managed: null, askPartner: vi.fn() }),
}));
vi.mock('./custom-apps-section', () => ({ CustomAppsSection: () => null, OfficialHostedAppsSection: () => null }));
vi.mock('@/hooks/queries/use-user-apps-queries', () => ({ useUserAppStore: () => ({ data: [] }) }));
vi.mock('./app-access-request-dialog', () => ({ AppAccessRequestDialog: () => null }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { AppStoreClient } from './app-store-client';
import { isOutsidePlan, PlanLockNotice } from './plan-lock';

const crm = (over: Partial<AvailableApp> = {}): AvailableApp => ({
  code: 'weldcrm',
  name: 'WeldCRM',
  description: 'Customers',
  icon: 'Users',
  category: 'Sales & Marketing',
  provider: 'WeldSuite',
  verified: true,
  isInstalled: false,
  includedInPlan: false,
  availableFrom: { slug: 'business', name: 'Business' },
  ...over,
});

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">{ui}</I18nProvider>
    </QueryClientProvider>,
  );

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('an app outside the plan', () => {
  it('is only locked when the server says so', () => {
    expect(isOutsidePlan({})).toBe(false);
    expect(isOutsidePlan({ includedInPlan: true })).toBe(false);
    expect(isOutsidePlan({ includedInPlan: false })).toBe(true);
  });

  it('names its plan in the store and offers no Install', () => {
    wrap(<AppStoreClient initialApps={[crm()]} categories={[]} canManage />);
    expect(screen.getByText('In Business')).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByRole('link', { name: /WeldCRM/ }));
    expect(screen.getByText('In Business')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install' })).not.toBeInTheDocument();
  });

  it('can still be uninstalled when it was installed before', () => {
    wrap(<AppStoreClient initialApps={[crm({ isInstalled: true })]} categories={[]} canManage />);
    fireEvent.mouseEnter(screen.getByRole('link', { name: /WeldCRM/ }));
    expect(screen.getByRole('button', { name: 'Uninstall' })).toBeInTheDocument();
  });

  it('links to the plans for who manages apps', () => {
    const { rerender } = wrap(<PlanLockNotice app={crm()} canManage />);
    expect(screen.getByText('WeldCRM is part of the Business plan.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View plans' })).toHaveAttribute('href', '/settings/plans');
    rerender(
      <I18nProvider initialLanguage="en">
        <PlanLockNotice app={crm({ availableFrom: null })} canManage={false} />
      </I18nProvider>,
    );
    expect(screen.getByText('WeldCRM is not part of your plan.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View plans' })).not.toBeInTheDocument();
  });
});
