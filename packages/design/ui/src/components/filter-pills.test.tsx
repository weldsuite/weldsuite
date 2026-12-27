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
});
