import type { Meta, StoryObj } from '@storybook/react';
import { Users } from 'lucide-react';

import { KpiCard, KpiDelta } from '@weldsuite/ui/components/kpi-card';

const meta = {
  title: 'Data Display/KpiDelta',
  component: KpiDelta,
  argTypes: {
    direction: { control: 'inline-radio', options: ['up', 'down', 'flat'] },
    good: { control: 'inline-radio', options: [true, false, null] },
  },
  args: { direction: 'up', percent: 12.5, good: true, suffix: 'vs previous period' },
} satisfies Meta<typeof KpiDelta>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Up and good: green arrow and percent; a screen reader hears "up 12.5% compared with the previous period". */
export const UpGood: Story = {};

/** Down and bad: red. */
export const DownBad: Story = { args: { direction: 'down', percent: -8.3, good: false } };

/** A longer reply time is down and good. */
export const DownGood: Story = { args: { direction: 'down', percent: -20, good: true } };

/** A neutral metric (headcount): the arrow stays muted. */
export const Neutral: Story = { args: { direction: 'up', percent: 4, good: null } };

export const Flat: Story = { args: { direction: 'flat', percent: 0, good: null } };

/** The previous value was 0: no percentage, only the arrow. */
export const NoPercent: Story = { args: { direction: 'up', percent: null, good: true } };

export const InAKpiCard: Story = {
  render: (args) => (
    <div className="w-[260px]">
      <KpiCard label="New leads" value="1,284" icon={Users} hint={<KpiDelta {...args} />} />
    </div>
  ),
};
