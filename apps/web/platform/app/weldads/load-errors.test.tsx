/** WeldAds pages when the ads could not be read: say so with a retry, never zeros or "nothing here". */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

type Query = { data?: unknown; isLoading: boolean; isError: boolean; refetch: () => void };
const env = vi.hoisted(() => ({ connections: {} as Query, accounts: {} as Query, campaigns: {} as Query }));

vi.mock('@/hooks/queries/use-weldads-queries', () => ({
  useWeldAdsConnections: () => env.connections,
  useWeldAdsAccounts: () => env.accounts,
  useWeldAdsCampaigns: () => env.campaigns,
  useUpdateWeldAdsAccount: () => ({ mutateAsync: vi.fn() }),
  useUpdateWeldAdsCampaign: () => ({ mutateAsync: vi.fn() }),
  isAddedByHand: () => false,
  useCreateWeldAdsAccount: () => ({ mutateAsync: vi.fn() }),
  useDeleteWeldAdsAccount: () => ({ mutateAsync: vi.fn() }),
  useDeleteWeldAdsConnection: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: vi.fn() }));
vi.mock('@/lib/router', () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('@/components/kpi-card-link', () => ({
  KpiCardLink: ({ label, value }: { label: string; value: unknown }) => <p>{`${label}: ${String(value)}`}</p>,
}));
vi.mock('./campaigns/campaign-form-dialog', () => ({ CampaignFormDialog: () => null }));

import WeldAdsOverviewPage from './page';
import WeldAdsAccountsPage from './accounts/page';
import WeldAdsCampaignsPage from './campaigns/page';

const ok = (data: unknown): Query => ({ data, isLoading: false, isError: false, refetch: vi.fn() });
const failed = (): Query => ({ isLoading: false, isError: true, refetch: vi.fn() });
const retry = () => screen.getByRole('button', { name: /again|retry/i });

beforeEach(() => {
  env.connections = ok([{ id: 'adc_1', platform: 'facebook' }]);
  env.accounts = ok([{ id: 'ada_1', name: 'Shop', isSelected: true }]);
  env.campaigns = ok({ data: [], pagination: { totalCount: 4 } });
});

describe('the overview', () => {
  it('counts what it could read', () => {
    render(<WeldAdsOverviewPage />);
    expect(screen.getAllByText(/: 1$/)).toHaveLength(2);
    expect(screen.getByText(/: 4$/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('counts none in a new workspace', () => {
    env.accounts = ok([]);
    render(<WeldAdsOverviewPage />);
    expect(screen.getAllByText(/: 0$/)).toHaveLength(2);
  });

  it('shows a dash, not 0, for what failed, and reads only that again', async () => {
    env.campaigns = failed();
    render(<WeldAdsOverviewPage />);
    expect(screen.getByText(/: —$/)).toBeInTheDocument();
    await userEvent.click(retry());
    expect(env.campaigns.refetch).toHaveBeenCalledOnce();
    expect(env.accounts.refetch).not.toHaveBeenCalled();
  });
});

describe('the ad accounts', () => {
  it('do not read as "nothing connected" when they could not be read', async () => {
    env.connections = failed();
    render(<WeldAdsAccountsPage />);
    await userEvent.click(retry());
    expect(env.connections.refetch).toHaveBeenCalledOnce();
  });
});

describe('the campaigns', () => {
  it('offer to add the first ad account when there is none', () => {
    env.accounts = ok([]);
    env.campaigns = ok({ data: [] });
    render(<WeldAdsCampaignsPage />);
    expect(screen.getByRole('button', { name: 'Create campaign' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add ad account' })).toBeEnabled();
  });

  it('offer a retry when they could not be read', async () => {
    env.campaigns = failed();
    render(<WeldAdsCampaignsPage />);
    await userEvent.click(retry());
    expect(env.campaigns.refetch).toHaveBeenCalledOnce();
  });

  it('offer a retry when the ad accounts are what failed', async () => {
    env.accounts = failed();
    render(<WeldAdsCampaignsPage />);
    await userEvent.click(retry());
    expect(env.accounts.refetch).toHaveBeenCalledOnce();
  });

  it('are listed with dashes for figures there are none of', () => {
    env.campaigns = ok({ data: [{ id: 'c', name: 'Spring', status: 'ACTIVE', metrics: { clicks: 0 } }] });
    render(<WeldAdsCampaignsPage />);
    expect(screen.getByRole('cell', { name: '0' })).toBeInTheDocument();
    expect(screen.getAllByRole('cell', { name: '—' })).toHaveLength(3);
  });
});
