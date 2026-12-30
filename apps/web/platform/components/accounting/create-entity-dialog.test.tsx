import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ push: vi.fn(), post: vi.fn() }));

vi.mock('@/hooks/queries/use-legal-entities-queries', () => ({
  useLegalEntities: (options?: { app?: string }) => ({
    data: options?.app === 'weldbooks'
      ? [{ id: 'ent_with_books', name: 'Has Books BV', jurisdictionCode: 'NL', baseCurrency: 'EUR', isActive: true }]
      : [
          { id: 'ent_with_books', name: 'Has Books BV', jurisdictionCode: 'NL', baseCurrency: 'EUR', isActive: true },
          { id: 'ent_hr_only', name: 'HR Only BV', jurisdictionCode: 'NL', baseCurrency: 'EUR', isActive: true },
        ],
    isLoading: false,
  }),
}));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: env.push }) }));
vi.mock('@/hooks/use-current-accounting-entity', () => ({ useCurrentAccountingEntity: () => ({ setEntityId: vi.fn() }) }));
vi.mock('@/lib/api/weldbooks-client', () => ({
  weldbooksApi: {
    get: async () => ({
      data: [
        { code: 'NL', name: 'Netherlands', defaultLocale: 'nl-NL', defaultCurrency: 'EUR' },
        { code: 'BE', name: 'Belgium', defaultLocale: 'nl-BE', defaultCurrency: 'EUR' },
        { code: 'IN', name: 'India', defaultLocale: 'en-IN', defaultCurrency: 'INR' },
        { code: 'US', name: 'United States', defaultLocale: 'en-US', defaultCurrency: 'USD' },
      ],
    }),
    post: env.post,
  },
}));

import { CreateEntityDialog } from './create-entity-dialog';
import { polyfillRadixSelect, renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';

async function chooseJurisdiction(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(screen.getAllByRole('combobox')[0]);
  await user.click(await screen.findByRole('option', { name }));
}

describe('CreateEntityDialog', { timeout: 30_000 }, () => {
  beforeAll(polyfillRadixSelect);
  beforeEach(() => {
    env.push.mockReset();
    env.post.mockReset().mockResolvedValue({ data: { id: 'ent_new' } });
  });

  it('sends a US entity to the setup guide instead of creating one without a legal form', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderWithProviders(<CreateEntityDialog open onOpenChange={onOpenChange} />);

    await chooseJurisdiction(user, /United States/);

    expect(screen.getByTestId('us-setup-notice')).toHaveTextContent('Set up a US entity');
    expect(screen.queryByLabelText(/Name/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start US setup' }));

    expect(env.push).toHaveBeenCalledWith('/settings/entities/add');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(env.post).not.toHaveBeenCalled();
  });

  it('still creates a Dutch entity right here, with its business address', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateEntityDialog open onOpenChange={vi.fn()} />);

    expect(screen.queryByTestId('us-setup-notice')).not.toBeInTheDocument();
    await user.type(await screen.findByLabelText(/Name/), 'WeldCorp BV');

    // The address is asked for, and the entity is not created without a street and city.
    expect(screen.getByTestId('entity-address')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Create/ })).toBeDisabled();
    await user.type(screen.getByLabelText('Address line 1'), 'Damrak 1');
    await user.type(screen.getByLabelText('Postal code'), '1012 LG');
    await user.type(screen.getByLabelText('City'), 'Amsterdam');
    await user.click(screen.getByRole('button', { name: /^Create/ }));

    await waitFor(() => expect(env.post).toHaveBeenCalledTimes(1));
    expect(env.post.mock.calls[0][0]).toBe('/accounting-entities');
    expect(env.post.mock.calls[0][1]).toMatchObject({
      name: 'WeldCorp BV',
      jurisdictionCode: 'NL',
      baseCurrency: 'EUR',
      address: { line1: 'Damrak 1', postalCode: '1012 LG', city: 'Amsterdam', country: 'NL' },
    });
  });

  it('creates a Belgian entity with its books in the chosen language', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateEntityDialog open onOpenChange={vi.fn()} />);

    expect(screen.queryByRole('combobox', { name: 'Language of your books' })).not.toBeInTheDocument();
    await chooseJurisdiction(user, /Belgium/);
    await user.click(await screen.findByRole('combobox', { name: 'Language of your books' }));
    await user.click(await screen.findByRole('option', { name: 'French' }));
    await user.type(screen.getByLabelText(/Name/), 'WeldCorp SRL');
    await user.type(screen.getByLabelText('Address line 1'), 'Rue Neuve 1');
    await user.type(screen.getByLabelText('City'), 'Bruxelles');
    await user.click(screen.getByRole('button', { name: /^Create/ }));

    await waitFor(() => expect(env.post).toHaveBeenCalledTimes(1));
    expect(env.post.mock.calls[0][1]).toMatchObject({
      jurisdictionCode: 'BE',
      locale: 'fr-BE',
      timezone: 'Europe/Brussels',
      address: { country: 'BE' },
    });
  });

  it('creates a WeldBooks administration from an existing legal entity', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateEntityDialog open onOpenChange={vi.fn()} />);

    await user.click(screen.getByRole('tab', { name: 'Use an existing legal entity' }));
    // Name, address and tax numbers come from the entity, so they are not asked for here.
    expect(screen.queryByTestId('entity-address')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Create/ })).toBeDisabled();

    await user.click(screen.getByLabelText('Legal entity'));
    // An entity that already has WeldBooks is not offered.
    expect(screen.queryByRole('option', { name: /Has Books BV/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: /HR Only BV/ }));
    await user.click(screen.getByRole('button', { name: /^Create/ }));

    await waitFor(() => expect(env.post).toHaveBeenCalledTimes(1));
    expect(env.post.mock.calls[0][0]).toBe('/accounting-entities');
    expect(env.post.mock.calls[0][1]).toMatchObject({ legalEntityId: 'ent_hr_only', seedDefaults: true });
    expect(env.post.mock.calls[0][1]).not.toHaveProperty('name');
  });

  it('asks an Indian entity for its address with a GST state picker', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateEntityDialog open onOpenChange={vi.fn()} />);

    await chooseJurisdiction(user, /India/);
    await user.type(await screen.findByLabelText(/Name/), 'WeldCorp Pvt Ltd');
    await user.type(screen.getByLabelText('Address line 1'), '12 Linking Road');
    await user.type(screen.getByLabelText('City'), 'Mumbai');

    // The state is a picker of the GST states (with their GST codes), not free text.
    await user.click(screen.getByRole('combobox', { name: 'State / province' }));
    await user.click(await screen.findByRole('option', { name: 'Maharashtra (27)' }));
    await user.click(screen.getByRole('button', { name: /^Create/ }));

    await waitFor(() => expect(env.post).toHaveBeenCalledTimes(1));
    expect(env.post.mock.calls[0][1]).toMatchObject({
      jurisdictionCode: 'IN',
      address: { line1: '12 Linking Road', city: 'Mumbai', state: 'Maharashtra', country: 'IN' },
    });
  });
});
