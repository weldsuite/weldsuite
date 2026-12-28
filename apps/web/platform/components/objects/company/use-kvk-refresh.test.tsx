import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { Company } from '@weldsuite/app-api-client/schemas/companies';

const env = vi.hoisted(() => ({
  available: true,
  can: true,
  kvkDetails: vi.fn(),
  save: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: env.success, error: env.error } }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.can }));
vi.mock('@/hooks/queries/use-company-lookup-queries', () => ({
  useKvkDetailsAvailable: () => env.available,
  useCompanyLookup: () => ({ kvkDetails: env.kvkDetails }),
}));

import { kvkNumberOf, useKvkRefresh } from './use-kvk-refresh';

const company = {
  id: 'cmp_1',
  displayName: 'Test BV',
  name: 'Test BV',
  registrationNumber: '6875 0110',
  website: 'https://www.test.example/',
  industry: null,
  primaryAddress: { line1: 'Oude straat 1', postalCode: '1000AA', city: 'Amsterdam', country: 'NL' },
} as unknown as Company;

const details = {
  source: 'kvk',
  name: 'Test BV',
  registrationNumber: '68750110',
  industry: 'Teelt van appels en peren',
  website: 'test.example',
  sbiActivities: [],
  address: { line1: 'Nieuwe straat 2', postalCode: '2000BB', city: 'Haarlem', country: 'NL' },
};

function Harness({ of = company }: Readonly<{ of?: Company }>) {
  const { available, refresh, dialog } = useKvkRefresh(of, env.save);
  return (
    <>
      {available && (
        <button type="button" onClick={() => void refresh()}>
          refresh
        </button>
      )}
      {dialog}
    </>
  );
}

const show = (of?: Company) =>
  render(
    <I18nProvider initialLanguage="en">
      <Harness of={of} />
    </I18nProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  env.available = true;
  env.can = true;
  env.kvkDetails.mockResolvedValue(details);
  env.save.mockResolvedValue(undefined);
});

describe('useKvkRefresh', () => {
  it('shows what differs and saves only what is ticked', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'refresh' }));
    expect(env.kvkDetails).toHaveBeenCalledWith('68750110');
    // The name and the website are the same, so only two fields are offered.
    expect(await screen.findAllByRole('checkbox')).toHaveLength(2);
    expect(screen.getByText('Nieuwe straat 2, 2000BB Haarlem, NL')).toBeTruthy();
    expect(env.save).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: /Industry/ }));
    await user.click(screen.getByRole('button', { name: 'Update company' }));
    expect(env.save).toHaveBeenCalledWith({ primaryAddress: details.address });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says so when nothing differs', async () => {
    env.kvkDetails.mockResolvedValue({ source: 'kvk', name: 'TEST BV', sbiActivities: [] });
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'refresh' }));
    await waitFor(() => expect(env.success).toHaveBeenCalledWith('This company already matches KvK'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the dialog open when saving fails, and reports a failed lookup', async () => {
    env.save.mockRejectedValueOnce(new Error('no'));
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'refresh' }));
    await user.click(await screen.findByRole('button', { name: 'Update company' }));
    await waitFor(() => expect(env.save).toHaveBeenCalled());
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    env.kvkDetails.mockRejectedValueOnce(new Error('down'));
    await user.click(screen.getByRole('button', { name: 'refresh' }));
    await waitFor(() => expect(env.error).toHaveBeenCalled());
  });

  it.each([
    ['without the KvK details', () => { env.available = false; }, company],
    ['without the right to change companies', () => { env.can = false; }, company],
    ['without a KvK number', () => undefined, { ...company, registrationNumber: null } as Company],
  ])('is not offered %s', (_, arrange, of) => {
    arrange();
    show(of);
    expect(screen.queryByRole('button', { name: 'refresh' })).toBeNull();
  });

  it('reads a KvK number only from a Dutch company', () => {
    expect(kvkNumberOf(company)).toBe('68750110');
    expect(kvkNumberOf({ registrationNumber: '68750110', primaryAddress: { country: 'BE' } })).toBeNull();
    expect(kvkNumberOf({ registrationNumber: 'HRB 1234', primaryAddress: null })).toBeNull();
  });
});
