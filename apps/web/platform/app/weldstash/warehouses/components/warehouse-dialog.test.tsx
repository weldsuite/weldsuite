import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const create = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useCreateWeldstashWarehouse: () => ({ mutateAsync: create }),
  useUpdateWeldstashWarehouse: () => ({ mutateAsync: vi.fn() }),
}));

import { WarehouseDialog } from './warehouse-dialog';

it('asks for a missing name in plain words', async () => {
  render(<WarehouseDialog open onOpenChange={vi.fn()} />);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Create' }));
  expect(await screen.findByText('Fill in this field.')).toBeInTheDocument();
  expect(create).not.toHaveBeenCalled();
});
