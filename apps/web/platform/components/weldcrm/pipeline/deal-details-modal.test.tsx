import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: async () => ({ data: [] }) }) }),
}));

import { DealDetailsModal } from './deal-details-modal';

const stages = [{ id: 'stg_1', name: 'Lead' }];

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
});
