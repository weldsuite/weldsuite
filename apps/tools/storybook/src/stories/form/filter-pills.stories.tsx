import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { FilterPills, type ActiveFilter } from '@weldsuite/ui/components/filter-pills';

const SIZES = ['S', 'M', 'L', 'XL'].map((size) => ({ label: size, value: size.toLowerCase() }));

const meta = {
  title: 'Form/FilterPills',
  component: FilterPills,
  args: {
    filters: [],
    filterConfigs: [{ field: 'size', label: 'Shirt size', options: SIZES }],
    onFiltersChange: () => {},
  },
  render: function Controlled(args) {
    const [filters, setFilters] = useState<ActiveFilter[]>(args.filters);
    return <FilterPills {...args} filters={filters} onFiltersChange={setFilters} />;
  },
} satisfies Meta<typeof FilterPills>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithFilter: Story = {
  args: { filters: [{ id: 'size', field: 'size', operator: 'is', value: 'xl' }] },
};

/** `operators` limits the conditions to what the list can answer. With one, choosing it is skipped. */
export const OneCondition: Story = {
  args: { filterConfigs: [{ field: 'size', label: 'Shirt size', options: SIZES, operators: ['is'] }] },
};
