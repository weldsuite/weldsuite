import type { Meta, StoryObj } from '@storybook/react';
import { Clock, Euro, Percent, Users } from 'lucide-react';

import { KpiRow } from '@weldsuite/ui/components/kpi-row';

const meta = {
  title: 'Data Display/KpiRow',
  component: KpiRow,
  args: {
    changeSuffix: 'vs previous period',
    items: [
      {
        key: 'leads',
        label: 'New leads',
        value: '1,284',
        icon: Users,
        change: { direction: 'up', percent: 12.5, good: true },
      },
      {
        key: 'won',
        label: 'Won value',
        value: '€48,200.00',
        icon: Euro,
        hint: '$6,000.00 · £1,200.00',
        change: { direction: 'down', percent: -3.1, good: false },
      },
      { key: 'rate', label: 'Win rate', value: '24.5%', icon: Percent, change: { direction: 'flat', percent: 0, good: null } },
      {
        key: 'cycle',
        label: 'Median sales cycle',
        value: '9 d 4 h',
        icon: Clock,
        change: { direction: 'down', percent: -20, good: true },
      },
    ],
  },
} satisfies Meta<typeof KpiRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Without a comparison the tiles show only their values. */
export const NoComparison: Story = {
  args: {
    changeSuffix: undefined,
    items: [
      { key: 'leads', label: 'New leads', value: '1,284', icon: Users },
      { key: 'rate', label: 'Win rate', value: '24.5%', icon: Percent },
    ],
  },
};

export const Loading: Story = {
  args: {
    items: [
      { key: 'leads', label: 'New leads', value: '', loading: true },
      { key: 'won', label: 'Won value', value: '', loading: true },
    ],
  },
};
