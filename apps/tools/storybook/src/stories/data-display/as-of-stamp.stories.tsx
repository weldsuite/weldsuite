import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { AsOfStamp } from '@weldsuite/ui/components/as-of-stamp';

const meta = {
  title: 'Data Display/AsOfStamp',
  component: AsOfStamp,
  args: { asOf: new Date().toISOString() },
} satisfies Meta<typeof AsOfStamp>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Read today: only the time. */
export const Today: Story = {};

/** Read on another day: the date comes with the time. */
export const EarlierDay: Story = {
  args: { asOf: new Date(Date.now() - 3 * 86_400_000).toISOString() },
};

/** With a refresh button; here it "refreshes" for a second. */
export const WithRefresh: Story = {
  render: (args) => {
    const [refreshing, setRefreshing] = useState(false);
    return (
      <AsOfStamp
        {...args}
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          setTimeout(() => setRefreshing(false), 1000);
        }}
      />
    );
  },
};

export const Refreshing: Story = {
  args: { refreshing: true, onRefresh: () => undefined },
};
