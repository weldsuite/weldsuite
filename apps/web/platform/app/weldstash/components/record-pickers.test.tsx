/** The WeldStash pickers search on the server, so records past the first page can be chosen. */

import { useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ listParams: [] as unknown[], fetchedIds: [] as string[] }));

const FIRST_PAGE = [{ id: 'sup_1', name: 'Acme' }, { id: 'sup_2', name: 'Baker' }];
const ZETA = { id: 'sup_300', name: 'Zeta' };

vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useWeldstashSuppliers: (params: { search?: string }) => {
    env.listParams.push(params);
    return { data: { data: params.search ? [ZETA].filter((s) => s.name.toLowerCase().includes(params.search!)) : FIRST_PAGE } };
  },
  useWeldstashSupplier: (id: string, enabled: boolean) => {
    if (enabled) env.fetchedIds.push(id);
    return { data: enabled ? { data: ZETA } : undefined };
  },
}));

import { SupplierPicker } from './record-pickers';

const onChange = vi.fn();

function Harness({ initial = '', ...props }: { initial?: string } & Partial<React.ComponentProps<typeof SupplierPicker>>) {
  const [value, setValue] = useState(initial);
  return (
    <SupplierPicker
      aria-label="Supplier"
      placeholder="Choose a supplier"
      {...props}
      value={value}
      onChange={(id, supplier) => {
        setValue(id);
        onChange(id, supplier);
      }}
    />
  );
}

const trigger = () => screen.getByRole('combobox', { name: 'Supplier' });

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  env.listParams.length = 0;
  env.fetchedIds.length = 0;
  onChange.mockReset();
});

describe('SupplierPicker', () => {
  it('finds a supplier past the first page, and keeps its name once the search is gone', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(trigger()).toHaveTextContent('Choose a supplier');
    await user.click(trigger());
    expect(await screen.findByRole('option', { name: 'Acme' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Zeta' })).not.toBeInTheDocument();

    await user.keyboard('zeta');
    await user.click(await screen.findByRole('option', { name: 'Zeta' }));
    expect(env.listParams).toContainEqual({ limit: 100, search: 'zeta' });
    expect(onChange).toHaveBeenCalledWith('sup_300', ZETA);
    await waitFor(() => expect(env.listParams.at(-1)).toEqual({ limit: 100 }));
    expect(trigger()).toHaveTextContent('Zeta');
    expect(env.fetchedIds).toEqual([]);
  });

  it('looks up the name of a saved supplier that is not on the first page', () => {
    render(<Harness initial="sup_300" />);
    expect(env.fetchedIds).toContain('sup_300');
    expect(trigger()).toHaveTextContent('Zeta');
  });

  it('shows the name the caller knows without a request', () => {
    render(<Harness initial="sup_gone" valueLabel="Old Supplier BV" />);
    expect(trigger()).toHaveTextContent('Old Supplier BV');
    expect(env.fetchedIds).toEqual([]);
  });

  it('goes back to no supplier with the row for it', async () => {
    const user = userEvent.setup();
    render(<Harness initial="sup_1" emptyLabel="All suppliers" />);
    await user.click(trigger());
    await user.click(await screen.findByRole('option', { name: 'All suppliers' }));
    expect(onChange).toHaveBeenCalledWith('', undefined);
    expect(trigger()).toHaveTextContent('All suppliers');
  });

  it('leaves out excluded suppliers', async () => {
    const user = userEvent.setup();
    render(<Harness exclude={(supplier) => supplier.id === 'sup_1'} />);
    await user.click(trigger());
    expect(await screen.findByRole('option', { name: 'Baker' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Acme' })).not.toBeInTheDocument();
  });
});
