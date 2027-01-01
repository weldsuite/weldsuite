import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { AnalyticsRangePicker } from '@weldsuite/ui/components/analytics-range-picker';

const PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'last_90_days', label: 'Last 90 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'this_year', label: 'This year' },
  { value: 'all_time', label: 'All time' },
];

const meta = {
  title: 'Data Display/AnalyticsRangePicker',
  component: AnalyticsRangePicker,
  args: { value: 'last_30_days', presets: PRESETS, onValueChange: () => undefined },
  render: (args) => {
    const [value, setValue] = useState(args.value);
    const [compare, setCompare] = useState(args.compare ?? true);
    return (
      <AnalyticsRangePicker {...args} value={value} onValueChange={setValue} compare={compare} onCompareChange={setCompare} />
    );
  },
} satisfies Meta<typeof AnalyticsRangePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** A custom range is the value `YYYY-MM-DD..YYYY-MM-DD`. */
export const CustomRange: Story = { args: { value: '2026-11-03..2026-12-18' } };

/** Without the comparison switch: leave out `onCompareChange`. */
export const WithoutCompare: Story = {
  render: (args) => {
    const [value, setValue] = useState(args.value);
    return <AnalyticsRangePicker {...args} value={value} onValueChange={setValue} />;
  },
};

/** Presets only, no calendar. */
export const PresetsOnly: Story = { args: { allowCustom: false } };

export const Disabled: Story = { args: { disabled: true } };

/** The size of the small buttons in a toolbar or header row. */
export const Small: Story = {
  args: { size: 'sm' },
  render: (args) => {
    const [value, setValue] = useState(args.value);
    return <AnalyticsRangePicker {...args} value={value} onValueChange={setValue} />;
  },
};
