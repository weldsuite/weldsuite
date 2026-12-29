import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WmsSupplier } from '@/hooks/queries/use-weldstash-queries';

const env = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  defaults: { currency: 'EUR' as string | null, salesTax: false, isLoading: false },
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useCreateWeldstashSupplier: () => ({ mutateAsync: env.create }),
  useUpdateWeldstashSupplier: () => ({ mutateAsync: env.update }),
}));
vi.mock('../../lib/use-product-defaults', () => ({ useProductDefaults: () => env.defaults }));

import { SupplierDialog } from './supplier-dialog';

const supplier: WmsSupplier = {
  id: 'sup_1',
  name: 'Vis en Zonen',
  email: 'info@vis.example',
  currency: 'EUR',
  isActive: false,
  status: 'inactive',
  defaultLeadTimeDays: 5,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

beforeEach(() => {
  env.create.mockReset().mockResolvedValue({ data: { id: 'sup_new' } });
  env.update.mockReset().mockResolvedValue({ data: supplier });
  env.defaults = { currency: 'EUR', salesTax: false, isLoading: false };
});

describe('SupplierDialog', () => {
  it('creates a supplier from a name alone, in the workspace currency', async () => {
    const user = userEvent.setup();
    render(<SupplierDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText('Name'), 'Jansen');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(env.create).toHaveBeenCalledTimes(1));
    const data = env.create.mock.calls[0]![0];
    expect(data).toMatchObject({ name: 'Jansen', currency: 'EUR' });
    expect(data.email).toBeUndefined();
    expect(data.defaultLeadTimeDays).toBeUndefined();
  });

  it('leaves the currency to the server when the workspace has none', async () => {
    env.defaults = { currency: null, salesTax: false, isLoading: false };
    const user = userEvent.setup();
    render(<SupplierDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByLabelText('Name'), 'Jansen');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(env.create).toHaveBeenCalledTimes(1));
    expect(env.create.mock.calls[0]![0].currency).toBeUndefined();
  });

  it('does not send the status or currency it does not show when editing', async () => {
    const user = userEvent.setup();
    render(<SupplierDialog open onOpenChange={vi.fn()} supplier={supplier} />);
    const email = screen.getByLabelText('Email');
    await user.clear(email);
    await user.type(email, 'inkoop@vis.example');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(env.update).toHaveBeenCalledTimes(1));
    const { id, data } = env.update.mock.calls[0]![0];
    expect(id).toBe('sup_1');
    expect(data).toMatchObject({ email: 'inkoop@vis.example', defaultLeadTimeDays: 5 });
    expect(data).not.toHaveProperty('isActive');
    expect(data).not.toHaveProperty('currency');
  });

  it('clears the email address and lead time of a supplier', async () => {
    const user = userEvent.setup();
    render(<SupplierDialog open onOpenChange={vi.fn()} supplier={supplier} />);
    await user.clear(screen.getByLabelText('Email'));
    await user.clear(document.querySelector<HTMLInputElement>('#defaultLeadTimeDays')!);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(env.update).toHaveBeenCalledTimes(1));
    expect(env.update.mock.calls[0]![0].data).toMatchObject({ email: null, defaultLeadTimeDays: null });
  });
});
