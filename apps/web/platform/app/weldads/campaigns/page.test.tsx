/** The campaign list: what someone may do with a campaign, and what the page says when there are none. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const env = vi.hoisted(() => ({
  campaigns: [] as unknown[],
  accounts: [] as unknown[],
  denied: new Set<string>(),
  update: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@/hooks/queries/use-weldads-queries', () => ({
  useWeldAdsConnections: () => ({ data: [{ id: 'adc_1' }] }),
  useWeldAdsAccounts: () => ({ data: env.accounts }),
  useWeldAdsCampaigns: () => ({ data: { data: env.campaigns } }),
  useUpdateWeldAdsCampaign: () => ({ mutateAsync: env.update }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: (key: string) => !env.denied.has(key) }) }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: vi.fn() }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('../accounts/add-account-dialog', () => ({ AddAccountDialog: () => null }));
vi.mock('./campaign-form-dialog', () => ({
  CampaignFormDialog: ({ open, campaign }: { open: boolean; campaign: { name: string } | null }) =>
    open ? <p role="dialog">{campaign ? `Edit ${campaign.name}` : 'New'}</p> : null,
}));

import WeldAdsCampaignsPage from './page';

const t = en.weldads.module;

beforeEach(() => {
  env.campaigns = [{ id: 'adk_1', name: 'Spring', accountName: 'Shop', status: 'ACTIVE' }];
  env.accounts = [{ id: 'ada_1', name: 'Shop', isSelected: true }];
  env.denied.clear();
  env.update.mockReset().mockResolvedValue(undefined);
  env.toast.success.mockReset();
  env.toast.error.mockReset();
});

async function choose(action: string) {
  render(<WeldAdsCampaignsPage />);
  await userEvent.click(screen.getByRole('button', { name: t.actions }));
  await userEvent.click(await screen.findByRole('menuitem', { name: action }));
}

describe('a campaign', () => {
  it('is paused while it runs', async () => {
    await choose(t.pauseCampaign);
    expect(env.update).toHaveBeenCalledWith({ id: 'adk_1', status: 'PAUSED' });
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith(t.pauseSuccess));
  });

  it('is started while it is paused', async () => {
    env.campaigns = [{ id: 'adk_1', name: 'Spring', status: 'PAUSED' }];
    await choose(t.activateCampaign);
    expect(env.update).toHaveBeenCalledWith({ id: 'adk_1', status: 'ACTIVE' });
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith(t.activateSuccess));
  });

  it('says why it could not be paused', async () => {
    env.update.mockRejectedValue(new Error('The ad platform refused'));
    await choose(t.pauseCampaign);
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('The ad platform refused'));
  });

  it('opens in the form to be edited, and a new one opens an empty form', async () => {
    await choose(t.editCampaign);
    expect(screen.getByRole('dialog')).toHaveTextContent('Edit Spring');
    await userEvent.click(screen.getByRole('button', { name: t.createCampaign }));
    expect(screen.getByRole('dialog')).toHaveTextContent('New');
  });
});

describe('the page', () => {
  it('offers no changes to someone who may only read', () => {
    env.denied.add('ad_campaigns:create').add('ad_campaigns:update');
    render(<WeldAdsCampaignsPage />);
    expect(screen.getByRole('cell', { name: 'Spring' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says that there are no campaigns, and where to pick an ad account first', () => {
    env.campaigns = [];
    env.accounts = [{ id: 'ada_1', name: 'Shop', isSelected: false }];
    render(<WeldAdsCampaignsPage />);
    expect(screen.getByText(t.noCampaigns)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.createCampaign })).toBeDisabled();
    expect(screen.getByRole('link', { name: t.goToAccounts })).toHaveAttribute('href', '/weldads/accounts');
  });
});
