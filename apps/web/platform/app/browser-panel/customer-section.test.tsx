import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client/client';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanyPanelProps } from '@/components/objects/company/company-panel';
import type { PanelPage } from './use-panel';

const env = vi.hoisted(() => ({
  apps: [] as { appCode: string }[] | undefined,
  companies: { data: { data: [] as unknown[] } as { data: unknown[] } | undefined, error: null as unknown, isLoading: false, refetch: vi.fn() },
}));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: () => ({ data: env.apps }) }));
vi.mock('@/components/objects/company/use-company-data', () => ({ useCompanies: () => env.companies }));
vi.mock('@/lib/crm/company-logo', () => ({ logoDomainForCompany: () => undefined, useRowsWithCompanyLogos: (rows: unknown[]) => rows }));
vi.mock('@/lib/desktop', () => ({ getDesktop: () => null }));
vi.mock('./record-panel-providers', () => ({ RecordPanelProviders: ({ children }: { children: ReactNode }) => children }));
vi.mock('./conversations-tab', () => ({ ConversationsTab: () => null }));
vi.mock('./add-company-form', () => ({
  AddCompanyForm: ({ onCancel, onAdded }: { onCancel: () => void; onAdded: () => void }) => (
    <form aria-label="Company">
      <button type="button" onClick={onCancel}>Cancel</button>
      <button type="button" onClick={onAdded}>Save</button>
    </form>
  ),
}));
vi.mock('@/components/objects/company/company-panel', () => ({
  CompanyPanel: ({ id, extraTabs }: CompanyPanelProps) => (
    <section aria-label={`Company ${id}`}>{extraTabs?.map((tab) => tab.label).join() ?? 'No tabs added'}</section>
  ),
}));

import { CustomerSection } from './customer-section';

const mount = (url = 'https://www.acme-anvils.com/about') =>
  render(
    <I18nProvider initialLanguage="en">
      <CustomerSection page={{ tabId: 7, url, title: 'About Acme' } as PanelPage} />
    </I18nProvider>,
  );

describe('the customer behind a website', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.apps = [{ appCode: 'weldcrm' }, { appCode: 'welddesk' }];
    env.companies = { data: { data: [] }, error: null, isLoading: false, refetch: vi.fn() };
  });

  it('says nothing before the apps and the company are known', () => {
    env.apps = undefined;
    const { unmount } = mount();
    expect(screen.queryByRole('heading', { name: /./ })).toBeNull();
    unmount();
    env.apps = [{ appCode: 'weldcrm' }];
    env.companies = { ...env.companies, data: undefined, isLoading: true };
    mount();
    expect(screen.queryByText(/is not in WeldCRM yet/)).toBeNull();
  });

  it('needs WeldCRM, and a website of one company', () => {
    env.apps = [{ appCode: 'weldmail' }];
    const { unmount } = mount();
    expect(screen.getByText('WeldCRM is not available to you in this workspace.')).toBeTruthy();
    unmount();
    env.apps = [{ appCode: 'weldcrm' }];
    mount('http://192.168.1.10/');
    expect(screen.getByText('This is a public website, not the site of one company.')).toBeTruthy();
  });

  it.each([
    [new ApiError('Forbidden', 403), 'WeldCRM is not available to you in this workspace.'],
    [new ApiError('Server error', 500), "The company couldn't be looked up."],
    [new Error('Offline'), "The company couldn't be looked up."],
  ])('tells a missing permission from a failure (%s)', (error, message) => {
    env.companies = { ...env.companies, data: undefined, error };
    mount();
    expect(screen.getByText(message)).toBeTruthy();
  });

  it('goes back from the form without adding, and looks again after adding', async () => {
    mount();
    const add = () => userEvent.click(screen.getByRole('button', { name: 'Add to WeldCRM' }));
    await add();
    await userEvent.click(within(screen.getByRole('form', { name: 'Company' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('acme-anvils.com is not in WeldCRM yet')).toBeTruthy();
    await add();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(env.companies.refetch).not.toHaveBeenCalled();
    await add();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(env.companies.refetch).toHaveBeenCalledOnce();
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('has conversations only with WeldDesk', async () => {
    env.companies.data = { data: [{ id: 'com_1', displayName: 'Acme' }] };
    const { unmount } = mount();
    expect((await screen.findByRole('region', { name: 'Company com_1' })).textContent).toBe('Conversations');
    unmount();
    env.apps = [{ appCode: 'weldcrm' }];
    mount();
    expect((await screen.findByRole('region', { name: 'Company com_1' })).textContent).toBe('No tabs added');
  });

  it('lists companies that share the website, with or without a name or an address', () => {
    env.companies.data = { data: [{ id: 'com_1', displayName: 'Acme', email: 'info@acme.test' }, { id: 'com_2', displayName: ' ', email: null }] };
    mount();
    expect(screen.getByText('info@acme.test')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByText('#')).toBeTruthy();
  });
});
