import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { MetricPicker } from '@weldsuite/ui/components/metric-picker';

const OPTIONS = [
  { value: 'visitors', label: 'Visitors' },
  { value: 'pageviews', label: 'Pageviews' },
] as const;

type Metric = (typeof OPTIONS)[number]['value'];

function Picker() {
  const [value, setValue] = useState<Metric>('visitors');
  return <MetricPicker options={OPTIONS} value={value} onValueChange={setValue} />;
}

const meta = {
  title: 'Data Display/MetricPicker',
  component: Picker,
  parameters: {
    docs: {
      description: {
        component: "The title of a chart's headline figure that picks what the chart shows, as on the WeldBooks dashboard.",
      },
    },
  },
} satisfies Meta<typeof Picker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
