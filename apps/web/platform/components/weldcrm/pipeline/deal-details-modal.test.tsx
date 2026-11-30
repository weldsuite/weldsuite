import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: async () => ({ data: [] }) }) }),
}));

import { DealDetailsModal, checkDealForm } from './deal-details-modal';

const stages = [{ id: 'stg_1', name: 'Lead' }];
const locked = { id: 'company_1', name: 'Acme' };

function renderModal(onSubmit = vi.fn().mockResolvedValue(undefined)) {
  render(
    <DealDetailsModal open onOpenChange={vi.fn()} stages={stages} selectedStageId="stg_1" onSubmit={onSubmit} />,
  );
  return onSubmit;
}

describe('DealDetailsModal', () => {
  it('marks the name and the record as required', () => {
    renderModal();
    expect(screen.getByRole('textbox', { name: 'sweep.weldcrm.dealDetailsModal.dealName' })).toHaveAttribute(
      'aria-required',
      'true',
    );
    expect(screen.getByRole('combobox', { name: 'sweep.weldcrm.dealDetailsModal.recordLabel' })).toHaveAttribute('aria-required', 'true');
  });

  it('says what is missing instead of leaving the button disabled', async () => {
    const onSubmit = renderModal();
    const create = screen.getAllByRole('button', { name: 'sweep.weldcrm.dealDetailsModal.createDeal' }).at(-1)!;
    expect(create).toBeEnabled();

    fireEvent.change(screen.getByRole('textbox', { name: 'sweep.weldcrm.dealDetailsModal.dealName' }), {
      target: { value: 'Big deal' },
    });
    fireEvent.click(create);

    expect(await screen.findByRole('alert')).toHaveTextContent('sweep.weldcrm.dealDetailsModal.recordRequired');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('asks for a name before anything else', async () => {
    renderModal();
    fireEvent.click(screen.getAllByRole('button', { name: 'sweep.weldcrm.dealDetailsModal.createDeal' }).at(-1)!);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('sweep.weldcrm.dealDetailsModal.nameRequired'),
    );
  });
  it('flags a negative value on the field and in the alert, and does not create', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <DealDetailsModal open onOpenChange={vi.fn()} stages={stages} selectedStageId="stg_1" onSubmit={onSubmit} lockedCustomer={locked} />,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'sweep.weldcrm.dealDetailsModal.dealName' }), {
      target: { value: 'Big deal' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'sweep.weldcrm.dealDetailsModal.value' }));
    const valueInput = await screen.findByRole('spinbutton', { name: 'sweep.weldcrm.dealDetailsModal.value' });
    fireEvent.change(valueInput, { target: { value: '-5' } });

    expect(valueInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('sweep.weldcrm.dealDetailsModal.valueNegative');

    fireEvent.click(screen.getAllByRole('button', { name: 'sweep.weldcrm.dealDetailsModal.createDeal' }).at(-1)!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('creates the deal with the entered amount', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <DealDetailsModal open onOpenChange={vi.fn()} stages={stages} selectedStageId="stg_1" onSubmit={onSubmit} lockedCustomer={locked} />,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'sweep.weldcrm.dealDetailsModal.dealName' }), {
      target: { value: ' Big deal ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'sweep.weldcrm.dealDetailsModal.value' }));
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'sweep.weldcrm.dealDetailsModal.value' }), {
      target: { value: '2500' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'sweep.weldcrm.dealDetailsModal.createDeal' }).at(-1)!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Big deal', customerId: 'company_1', amount: 2500, stageId: 'stg_1' }),
    );
  });

  it('creates without an amount when no value was entered', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <DealDetailsModal open onOpenChange={vi.fn()} stages={stages} selectedStageId="stg_1" onSubmit={onSubmit} lockedCustomer={locked} />,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'sweep.weldcrm.dealDetailsModal.dealName' }), {
      target: { value: 'Quiet deal' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'sweep.weldcrm.dealDetailsModal.createDeal' }).at(-1)!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ amount: undefined });
  });
});

describe('checkDealForm', () => {
  const base = { value: '', title: 'Website', customerId: 'company_1', submitAttempted: false };

  it('flags a negative value straight away and blocks create', () => {
    const check = checkDealForm({ ...base, value: '-5000' });
    expect(check.amountIsNegative).toBe(true);
    expect(check.amountNumber).toBeNull();
    expect(check.canSubmit).toBe(false);
    expect(check.error).toBe('sweep.weldcrm.dealDetailsModal.valueNegative');
  });

  it('keeps a valid amount and has nothing to say', () => {
    const check = checkDealForm({ ...base, value: '12500.5' });
    expect(check.amountNumber).toBe(12500.5);
    expect(check.canSubmit).toBe(true);
    expect(check.error).toBeNull();
  });

  it('names a missing name or company only after a create attempt', () => {
    expect(checkDealForm({ ...base, title: '  ' }).error).toBeNull();
    expect(checkDealForm({ ...base, title: '  ', submitAttempted: true }).error).toBe('sweep.weldcrm.dealDetailsModal.nameRequired');
    const noRecord = checkDealForm({ ...base, customerId: undefined, submitAttempted: true });
    expect(noRecord.error).toBe('sweep.weldcrm.dealDetailsModal.recordRequired');
    expect(noRecord.showRecordError).toBe(true);
    expect(noRecord.canSubmit).toBe(false);
  });
});
