import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';

const mutate = vi.fn();
const settings = { data: { manualForecast: null as { amount: string; reason: string } | null, history: [] } };

vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'prj_1' }) }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ isAdmin: true }) }));
vi.mock('@/hooks/queries/use-project-finance-queries', () => ({
  useProjectFinance: () => ({
    data: { canSeeAmounts: true, currency: 'EUR', figures: { forecast: '150000', budget: '160000', variance: '-10000', forecastSource: 'cpi' } },
  }),
  useFinanceSettings: () => settings,
  useSaveForecast: () => ({ mutate, isPending: false }),
}));

import FinanceForecastPage from './page';

const nlForm = (nl.flowFinance as typeof en.flowFinance).forecast.form;
const enForm = en.flowFinance.forecast.form;

async function fill(language: 'en' | 'nl', amount: string) {
  const form = language === 'nl' ? nlForm : enForm;
  const user = userEvent.setup();
  render(
    <I18nProvider initialLanguage={language}>
      <FinanceForecastPage />
    </I18nProvider>,
  );
  const field = await screen.findByLabelText(form.amount);
  await user.clear(field);
  await user.type(field, amount);
  await user.type(screen.getByLabelText(form.reason), 'Extra');
  await user.click(screen.getByRole('button', { name: form.save }));
  return form;
}

describe('the manual forecast amount', () => {
  beforeEach(() => {
    mutate.mockClear();
    settings.data.manualForecast = null;
  });

  it('reads 195.000 as 195 thousand in Dutch', async () => {
    await fill('nl', '195.000');
    expect(mutate.mock.calls[0][0]).toEqual({ forecast: 195_000, reason: 'Extra' });
  });

  it('refuses an amount it can not read', async () => {
    const form = await fill('en', '195,00,0');
    expect(await screen.findByText(form.amountInvalid)).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('shows a saved amount so that saving it again keeps it', async () => {
    settings.data.manualForecast = { amount: '1234.50', reason: 'Old ' };
    const user = userEvent.setup();
    render(
      <I18nProvider initialLanguage="nl">
        <FinanceForecastPage />
      </I18nProvider>,
    );
    expect(await screen.findByLabelText(nlForm.amount)).toHaveValue('1234,5');
    await user.click(screen.getByRole('button', { name: nlForm.save }));
    expect(mutate.mock.calls[0][0]).toEqual({ forecast: 1234.5, reason: 'Old' });
  });
});
