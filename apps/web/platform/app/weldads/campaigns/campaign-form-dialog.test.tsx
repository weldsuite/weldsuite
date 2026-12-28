import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { AdAccount, AdCampaignRow } from '@/hooks/queries/use-weldads-queries';

const update = vi.hoisted(() => vi.fn());
const locale = vi.hoisted(() => ({ current: 'en' }));
vi.mock('@weldsuite/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/i18n')>()),
  getLocale: () => locale.current,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/queries/use-weldads-queries', () => ({
  useCreateWeldAdsCampaign: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateWeldAdsCampaign: () => ({ isPending: false, mutateAsync: update }),
}));

import { CampaignFormDialog } from './campaign-form-dialog';

const accounts: AdAccount[] = [
  { id: 'adacc_nl', connectionId: 'conn_1', platformAccountId: '101', name: 'Netherlands', isSelected: true },
  { id: 'adacc_de', connectionId: 'conn_1', platformAccountId: '102', name: 'Germany', isSelected: true },
  { id: 'adacc_old', connectionId: 'conn_1', platformAccountId: '103', name: 'Old account', isSelected: false },
];

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

afterEach(() => {
  cleanup();
  update.mockReset();
  locale.current = 'en';
});

describe('CampaignFormDialog', () => {
  // The reset that fills the form when it opens depended on a list rebuilt on
  // every render, so it ran on every render: "Maximum update depth exceeded".
  it('opens without resetting itself on every render', () => {
    render(
      <I18nProvider initialLanguage="en">
        <CampaignFormDialog open onOpenChange={vi.fn()} accounts={accounts} />
      </I18nProvider>,
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: /account/i }).textContent).toContain('Netherlands');
  });
});

describe('the budgets of a campaign', () => {
  const campaign: AdCampaignRow = {
    id: 'adcp_1',
    adAccountId: 'adacc_nl',
    platformCampaignId: '1',
    name: 'Spring',
    objective: 'OUTCOME_TRAFFIC',
    dailyBudget: 2550,
    lifetimeBudget: 100000,
  };
  const daily = () => screen.getByRole('textbox', { name: /daily/i });
  const save = async (typed: string) => {
    render(
      <I18nProvider initialLanguage="en">
        <CampaignFormDialog open onOpenChange={vi.fn()} accounts={accounts} campaign={campaign} />
      </I18nProvider>,
    );
    await userEvent.clear(daily());
    if (typed) await userEvent.type(daily(), typed);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  };

  it.each([
    ['en', '1,250.50', 125050],
    ['nl', '1.000', 100000],
    ['nl', '12,50', 1250],
  ])('reads an amount as %s writes it: %s', async (language, typed, minor) => {
    locale.current = language;
    await save(typed);
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ dailyBudget: minor, lifetimeBudget: 100000 })));
  });

  it.each(['1.000', '0', '-5', '12 euros'])('says so instead of saving %s', async (typed) => {
    await save(typed);
    await waitFor(() => expect(daily()).toHaveAttribute('aria-invalid', 'true'));
    expect(update).not.toHaveBeenCalled();
  });

  it('takes away a budget that was emptied', async () => {
    await save('');
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ dailyBudget: null, lifetimeBudget: 100000 })));
  });
});

describe('the name of a campaign', () => {
  it.each([
    ['', 'Enter a name'],
    ['x'.repeat(256), '255'],
  ])('says in words what is wrong with it', async (name, message) => {
    render(
      <I18nProvider initialLanguage="en">
        <CampaignFormDialog open onOpenChange={vi.fn()} accounts={accounts} campaign={{ id: 'c', adAccountId: 'adacc_nl', platformCampaignId: '1', name, objective: 'OUTCOME_TRAFFIC' }} />
      </I18nProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(new RegExp(message))).toBeInTheDocument();
    expect(screen.queryByText(/Too (small|big)/)).not.toBeInTheDocument();
  });
});
