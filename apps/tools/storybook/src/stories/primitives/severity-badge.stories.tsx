import type { Meta, StoryObj } from '@storybook/react';

import { SEVERITIES, SeverityBadge } from '@weldsuite/ui/components/severity-badge';

const meta = {
  title: 'Primitives/SeverityBadge',
  component: SeverityBadge,
  argTypes: {
    severity: { control: 'select', options: SEVERITIES },
  },
  args: { severity: 'high', children: 'High' },
} satisfies Meta<typeof SeverityBadge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const AllSeverities: Story = {
  render: () => (
    <div className="flex gap-2">
      {SEVERITIES.map((severity) => (
        <SeverityBadge key={severity} severity={severity}>
          {severity.charAt(0).toUpperCase() + severity.slice(1)}
        </SeverityBadge>
      ))}
    </div>
  ),
};
