import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LegalEntity } from '@weldsuite/app-api-client/schemas/legal-entities';
import { en } from '@weldsuite/i18n/locales/en';

const tg = en.settings.legalEntities.general;
const m = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock('@/components/shared/unsaved-changes-guard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('./legal-forms', () => ({ useLegalFormLabel: () => (code: string) => code }));
vi.mock('@/hooks/queries/use-legal-entities-queries', () => ({
  useUpdateLegalEntity: () => ({ mutateAsync: m.update, isPending: false }),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { GeneralTab } from './general-tab';

const entity = (address: Record<string, string>) =>
  ({ id: 'le_1', name: 'Acme', jurisdictionCode: address.country, baseCurrency: 'EUR', address }) as unknown as LegalEntity;

beforeEach(() => {
  m.update.mockReset();
  m.update.mockResolvedValue({});
});

describe('GeneralTab address', () => {
  it('shows the stored state of a US company as a choice of states', () => {
    renderWithProviders(<GeneralTab entity={entity({ country: 'US', city: 'Austin', state: 'TX' })} canEdit />);
    expect(screen.getByRole('combobox', { name: tg.state })).toHaveTextContent('Texas');
  });

  it('asks for a free text region elsewhere', () => {
    renderWithProviders(<GeneralTab entity={entity({ country: 'NL', city: 'Utrecht', state: 'Utrecht' })} canEdit />);
    expect(screen.getByRole('textbox', { name: tg.state })).toHaveValue('Utrecht');
  });

  it('sends back the parts of the address that the form does not show', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GeneralTab entity={entity({ country: 'NL', city: 'Utrecht', county: 'Binnenstad' })} canEdit />);
    const city = screen.getByRole('textbox', { name: tg.city });
    await user.clear(city);
    await user.type(city, 'Zeist');
    await user.click(screen.getByRole('button', { name: tg.save }));
    await waitFor(() => expect(m.update).toHaveBeenCalledTimes(1));
    expect(m.update.mock.calls[0][0].input.address).toMatchObject({ city: 'Zeist', county: 'Binnenstad' });
  });
});
