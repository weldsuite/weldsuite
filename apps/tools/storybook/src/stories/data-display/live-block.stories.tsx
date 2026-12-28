import type { Meta, StoryObj } from '@storybook/react';
import { ChartColumn, FileQuestion, Lock, TriangleAlert, Users } from 'lucide-react';

import { Button } from '@weldsuite/ui/components/button';
import {
  LiveBlock,
  LiveBlockMessage,
  LiveBlockSkeleton,
  LiveBlockTable,
} from '@weldsuite/ui/components/live-block';

/** WeldSuite data inside a document (a WeldKnow page): a frame, and what the reader's access allows inside it. */
const meta = {
  title: 'Data Display/LiveBlock',
  component: LiveBlock,
  argTypes: { onRefresh: { action: 'refreshed' } },
  args: {
    icon: Users,
    title: 'Key accounts',
    openHref: '#list',
    openLabel: 'Open in WeldCRM',
    refreshLabel: 'Refresh',
    children: null,
  },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof LiveBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

const columns = [
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'industry', label: 'Industry' },
  { key: 'employees', label: 'Employees', align: 'end' as const },
];

const rows = [
  { key: '1', href: '#1', cells: ['Acme Industries', 'info@acme.example', 'Manufacturing', '240'] },
  { key: '2', href: '#2', cells: ['Globex', 'hello@globex.example', 'Energy', '1,120'] },
  { key: '3', href: '#3', cells: ['Initech', '', 'Software', '64'] },
];

export const Rows: Story = {
  args: {
    meta: '58',
    onRefresh: () => {},
    children: <LiveBlockTable label="Key accounts" columns={columns} rows={rows} footer="Showing the first 3 of 58" />,
  },
};

/** The table scrolls inside the block; its header stays in view. */
export const WideAndLong: Story = {
  args: {
    onRefresh: () => {},
    children: (
      <LiveBlockTable
        label="Key accounts"
        columns={Array.from({ length: 9 }, (_, i) => ({ key: `c${i}`, label: `Column ${i + 1}` }))}
        rows={Array.from({ length: 30 }, (_, r) => ({
          key: String(r),
          cells: Array.from({ length: 9 }, (_, c) => `Row ${r + 1}, value ${c + 1}`),
        }))}
      />
    ),
  },
};

/** With a size of its own, as on a whiteboard: it takes the height around it and scrolls inside. */
export const FillsItsBox: Story = {
  args: {
    fill: true,
    children: (
      <LiveBlockTable
        label="Key accounts"
        columns={columns}
        rows={Array.from({ length: 30 }, (_, i) => ({ ...rows[i % rows.length]!, key: String(i) }))}
        footer="Showing the first 30 of 58"
      />
    ),
  },
  decorators: [
    (Story) => (
      <div className="h-72">
        <Story />
      </div>
    ),
  ],
};

export const Refreshing: Story = {
  args: {
    refreshing: true,
    onRefresh: () => {},
    children: <LiveBlockTable label="Key accounts" columns={columns} rows={rows} />,
  },
};

export const Loading: Story = {
  args: { title: 'CRM list', openHref: undefined, children: <LiveBlockSkeleton label="Loading" /> },
};

/** A reader without access never sees the source's name, only what kind of block it is. */
export const NoAccess: Story = {
  args: {
    title: 'CRM list',
    openHref: undefined,
    children: (
      <LiveBlockMessage icon={Lock} title="No access" description="You don't have permission to see this data." />
    ),
  },
};

export const NotAvailable: Story = {
  args: {
    title: 'WeldPanel chart',
    icon: ChartColumn,
    openHref: undefined,
    children: (
      <LiveBlockMessage
        icon={FileQuestion}
        title="Not available"
        description="The source was deleted, or it is not shared with you."
      />
    ),
  },
};

export const Failed: Story = {
  args: {
    onRefresh: () => {},
    children: (
      <LiveBlockMessage
        icon={TriangleAlert}
        title="The data could not be loaded"
        action={
          <Button size="sm" variant="outline">
            Try again
          </Button>
        }
      />
    ),
  },
};
