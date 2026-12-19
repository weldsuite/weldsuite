import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';

const options = [
  { value: 'project', label: 'Per project' },
  { value: 'person', label: 'Per person' },
  { value: 'activity', label: 'Per activity' },
  { value: 'entry', label: 'Every entry' },
] as const;

type Grouping = (typeof options)[number]['value'];

const meta = {
  title: 'Primitives/SegmentedControl',
  component: SegmentedControl,
  args: { options, value: 'project', onChange: () => {}, ariaLabel: 'Group the invoice lines' },
} satisfies Meta<typeof SegmentedControl>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One segment is always selected; arrow keys move between them and pressing the selected one keeps it. */
export const Default: Story = {
  render: (args) => {
    const [value, setValue] = useState<Grouping>('project');
    return <SegmentedControl {...args} value={value} onChange={(next) => setValue(next as Grouping)} />;
  },
};

/** The default size is taller, with slightly larger labels, for a control that is the main choice of a page or sits beside a 36px field. */
export const DefaultSize: Story = { args: { size: 'default', value: 'person' } };

const conversationFilters = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'channels', label: 'Channels' },
  { value: 'dms', label: 'DMs' },
  { value: 'groups', label: 'Groups' },
  { value: 'records', label: 'Records' },
] as const;

type ConversationFilter = (typeof conversationFilters)[number]['value'];

/** Chips: separate pills that wrap, for a filter above a narrow list. */
export const Chips: Story = {
  args: { options: conversationFilters, value: 'all', variant: 'chips', ariaLabel: 'Show conversations' },
  render: (args) => {
    const [value, setValue] = useState<ConversationFilter>('all');
    return (
      <div className="w-[340px]">
        <SegmentedControl {...args} value={value} onChange={(next) => setValue(next as ConversationFilter)} />
      </div>
    );
  },
};
