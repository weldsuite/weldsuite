import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaxRate } from '@/lib/api/domains/weldbooks';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useCreateTaxRate: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateTaxRate: () => ({ mutateAsync: mocks.update, isPending: false }),
}));

import { TaxRateFormDialog } from './tax-rate-form-dialog';

const high = {
  id: 'txr_1',
  name: 'BTW Hoog 21%',
  rate: '21.0000',
  type: 'sales',
  isActive: true,
  isDefault: true,
  taxCategoryCode: 'S',
  jurisdictionMetadata: { box: '1a' },
  ledgerAccountId: 'acc_1',
} as unknown as TaxRate;

const onOpenChange = vi.fn();
const renderDialog = (taxRate: TaxRate | null, rates: TaxRate[] = [high]) =>
  render(
    <TaxRateFormDialog
      open
      onOpenChange={onOpenChange}
      taxRate={taxRate}
      rates={rates}
      entityId="ent_1"
      jurisdictionCode="NL"
    />,
  );

async function fillNewRate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('combobox', { name: /tax treatment/i }));
  await user.click(await screen.findByRole('option', { name: 'BTW Hoog 21%' }));
  await user.type(screen.getByLabelText(/^name/i), 'BTW Hoog 22%');
  const percentage = screen.getByLabelText(/^percentage/i);
  await user.clear(percentage);
  await user.type(percentage, '22,5');
}

describe('TaxRateFormDialog', () => {
  beforeAll(() => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({ data: { id: 'txr_new' } });
    mocks.update.mockResolvedValue({ data: high });
  });

  it('adds a rate that is reported like the treatment it starts from', async () => {
    const user = userEvent.setup();
    renderDialog(null);
    await fillNewRate(user);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith({
        entityId: 'ent_1',
        jurisdictionCode: 'NL',
        name: 'BTW Hoog 22%',
        description: '',
        rate: '22.5',
        type: 'sales',
        isDefault: false,
        isActive: true,
        taxCategoryCode: 'S',
        jurisdictionMetadata: { box: '1a' },
        ledgerAccountId: 'acc_1',
      }),
    );
    expect(mocks.update).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('takes the default mark from the other rate, and says so when that fails', async () => {
    mocks.update.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderDialog(null);
    await fillNewRate(user);
    await user.click(screen.getByRole('switch', { name: 'Default rate' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ id: 'txr_1', data: { isDefault: false } }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
  });

  it('asks for a treatment, a name and a valid percentage', async () => {
    const user = userEvent.setup();
    renderDialog(null);
    await user.type(screen.getByLabelText(/^percentage/i), '101');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Name is required')).toBeTruthy();
    expect(screen.getByText('Enter a percentage from 0 to 100, with at most 4 decimals')).toBeTruthy();
    expect(screen.getAllByText('Choose a tax treatment').length).toBeGreaterThan(1);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('never sends the percentage, use or treatment of an existing rate', async () => {
    const user = userEvent.setup();
    renderDialog(high);
    await user.type(screen.getByLabelText(/^name/i), ' (old)');
    await user.click(screen.getByRole('switch', { name: 'Active' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith({
        id: 'txr_1',
        data: { name: 'BTW Hoog 21% (old)', description: '', isDefault: true, isActive: false },
      }),
    );
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it('stays open when saving fails', async () => {
    mocks.update.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderDialog(high);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith('Could not save the tax rate', { description: 'offline' }),
    );
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
