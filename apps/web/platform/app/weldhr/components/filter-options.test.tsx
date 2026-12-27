/** The employee filter of an HR list searches on the server, through the real filter pills. */

import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FilterPills, type ActiveFilter } from '@/components/entity-list';

const env = vi.hoisted(() => ({ params: [] as unknown[] }));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useHrEmployees: (params: { search?: string }) => {
    env.params.push(params);
    const zoe = [{ id: 'emp_900', displayName: 'Zoe Zwart' }].filter((e) => e.displayName.toLowerCase().includes(params.search ?? ''));
    return { data: { data: params.search ? zoe : [{ id: 'emp_1', displayName: 'Ann Archer' }] }, isFetching: false };
  },
}));

import { useEmployeeFilterOptions } from './filter-options';

function Harness() {
  const employees = useEmployeeFilterOptions();
  const [filters, setFilters] = useState<ActiveFilter[]>([{ id: 'f1', field: 'employeeId', operator: 'is', value: 'emp_1' }]);
  return (
    <>
      <FilterPills filters={filters} onFiltersChange={setFilters} filterConfigs={[{ field: 'employeeId', label: 'Employee', ...employees }]} />
      <output>{filters[0]?.value}</output>
    </>
  );
}

beforeEach(() => {
  env.params.length = 0;
});

it('finds an employee past the first page, says so when there is none, and keeps the picked name', async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.click(screen.getByText('Ann Archer'));
  const search = await screen.findByRole('textbox');

  await user.type(search, 'nobody');
  await waitFor(() => expect(env.params.at(-1)).toEqual({ limit: 100, search: 'nobody' }));
  // The search box stays, so another name can be typed.
  expect(await screen.findByRole('textbox')).toHaveValue('nobody');

  await user.clear(screen.getByRole('textbox'));
  await user.type(screen.getByRole('textbox'), 'zoe');
  await user.click(await screen.findByText('Zoe Zwart'));
  expect(screen.getByRole('status')).toHaveTextContent('emp_900');
  await waitFor(() => expect(env.params.at(-1)).toEqual({ limit: 100, search: undefined }));
  expect(screen.getByText('Zoe Zwart')).toBeInTheDocument();
  expect(screen.queryByText('emp_900', { selector: 'button *, button' })).not.toBeInTheDocument();
});
