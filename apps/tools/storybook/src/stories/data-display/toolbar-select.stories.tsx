import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { FilterButton } from '@weldsuite/ui/components/filter-button';
import { ListToolbar } from '@weldsuite/ui/components/list-toolbar';
import { ToolbarSelect, ToolbarSelectButton } from '@weldsuite/ui/components/toolbar-select';

const RANGES = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
] as const;

const COMPARE = [
  { value: 'previous', label: 'Previous period' },
  { value: 'off', label: 'No comparison' },
] as const;

const meta = {
  title: 'Data Display/ToolbarSelect',
  component: ToolbarSelect,
  parameters: {
    docs: {
      description: {
        component:
          "A choice on a page's toolbar: an outline button showing what is picked, opening a menu headed by what it picks. `display` lets the button say more than the option; `ToolbarSelectButton` is the button alone, for a popover with its own fields.",
      },
    },
  },
  args: {
    label: 'Date range',
    value: '30d',
    options: RANGES,
    onValueChange: () => undefined,
  },
} satisfies Meta<typeof ToolbarSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => {
    const [value, setValue] = useState(args.value);
    return <ToolbarSelect {...args} value={value} onValueChange={setValue} />;
  },
};

function OverviewToolbar() {
  const [range, setRange] = useState<(typeof RANGES)[number]['value']>('30d');
  const [compare, setCompare] = useState<(typeof COMPARE)[number]['value']>('previous');
  return (
    <ListToolbar
      leading={
        <>
          <ToolbarSelect label="Date range" value={range} options={RANGES} onValueChange={setRange} />
          <ToolbarSelect
            label="Compare to"
            value={compare}
            options={COMPARE}
            onValueChange={setCompare}
            display={compare === 'previous' ? 'Compared to previous period' : 'No comparison'}
          />
          <FilterButton>Filter</FilterButton>
        </>
      }
    />
  );
}

/** The period, the comparison and the filters on a page's toolbar, as on the WeldPanel overview. */
export const OnAToolbar: Story = {
  name: 'On a toolbar',
  render: () => <OverviewToolbar />,
};

/** The button alone, as the trigger of a popover with more than a list. */
export const ButtonOnly: Story = {
  name: 'Button only',
  render: () => <ToolbarSelectButton aria-label="Date range: 3 Nov – 2 Dec">3 Nov – 2 Dec</ToolbarSelectButton>,
};
