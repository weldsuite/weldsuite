import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FilterPills, type ActiveFilter, type FilterConfig } from './filter-pills';

const OPTIONS = [
  { label: 'M', value: 'm' },
  { label: 'XL', value: 'xl' },
];

function setup(config: Partial<FilterConfig>) {
  const onChange = vi.fn<(filters: ActiveFilter[]) => void>();
  function Harness() {
    const [filters, setFilters] = useState<ActiveFilter[]>([]);
    return (
      <FilterPills
        filters={filters}
        filterConfigs={[{ field: 'size', label: 'Shirt size', options: OPTIONS, ...config }]}
        onFiltersChange={(next) => {
          onChange(next);
          setFilters(next);
        }}
      />
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getAllByRole('button')[0] as HTMLElement);
  fireEvent.click(screen.getByRole('button', { name: /Shirt size/ }));
  return onChange;
}

describe('FilterPills', () => {
  afterEach(cleanup);

  it('goes straight to the value when there is one condition to choose', async () => {
    const onChange = setup({ operators: ['is'] });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ field: 'size', operator: 'is', value: '' })]));
    fireEvent.click(await screen.findByRole('button', { name: 'XL' }));
    expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ operator: 'is', value: 'xl' })]);
  });

  it('asks for the condition first, and offers only the ones the list can answer', async () => {
    const onChange = setup({ filterType: 'text', operators: ['contains', 'is'] });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ operator: '' })]));
    expect(await screen.findByRole('button', { name: 'contains' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'is' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'is not' })).toBeNull();
  });

  describe('a date', () => {
    async function openDate() {
      const onChange = setup({ filterType: 'date', operators: ['is'] });
      await waitFor(() => expect(document.querySelector('input[type="date"]')).toBeTruthy());
      return { onChange, input: document.querySelector('input[type="date"]') as HTMLInputElement };
    }

    it('waits for a typed date to be finished', async () => {
      const { onChange, input } = await openDate();
      onChange.mockClear();
      fireEvent.keyDown(input, { key: '2' });
      // What the field reports after each digit of the year.
      for (const value of ['0002-03-15', '0020-03-15', '0202-03-15', '2026-03-15']) {
        fireEvent.change(input, { target: { value } });
        expect(onChange).not.toHaveBeenCalled();
      }
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ value: '2026-03-15' })]);
    });

    it('does not apply an unfinished year', async () => {
      const { onChange, input } = await openDate();
      onChange.mockClear();
      fireEvent.keyDown(input, { key: '2' });
      fireEvent.change(input, { target: { value: '0002-03-15' } });
      fireEvent.submit(input.form as HTMLFormElement);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('applies a day picked in the calendar right away', async () => {
      const { onChange, input } = await openDate();
      fireEvent.change(input, { target: { value: '2026-03-15' } });
      expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ value: '2026-03-15' })]);
    });
  });
});
