import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { ChartSection } from '@weldsuite/ui/components/chart-section';
import { MetricPicker } from '@weldsuite/ui/components/metric-picker';
import { RankedBars, RankedBarsColumnHeadings } from '@weldsuite/ui/components/ranked-bars';
import { TooltipProvider } from '@weldsuite/ui/components/tooltip';

const COLUMNS = { value: 'Visitors', secondary: 'Pageviews' };

const PAGES = [
  ['/', 9_487, 32_953],
  ['/pricing', 4_913, 16_723],
  ['/features/crm', 2_510, 8_875],
  ['/signup', 2_295, 7_540],
  ['/login', 1_816, 6_707],
].map(([page, visitors, views]) => ({
  key: String(page),
  label: String(page),
  value: Number(visitors),
  display: Number(visitors).toLocaleString('en-GB'),
  secondary: Number(views).toLocaleString('en-GB'),
}));

const meta = {
  title: 'Layout/ChartSection',
  component: ChartSection,
  parameters: {
    docs: {
      description: {
        component:
          "One block of a dashboard's grid, bare on the page as on the WeldBooks dashboard: a title (text, a link or a metric picker) with its buttons on the same row, then the body.",
      },
    },
  },
  decorators: [
    (Story) => (
      <TooltipProvider>
        <div className="w-[460px]">
          <Story />
        </div>
      </TooltipProvider>
    ),
  ],
  args: {
    title: 'Receivables by age',
    info: 'Open invoices by how long they have been due.',
    children: <p className="text-sm text-muted-foreground">The chart goes here.</p>,
  },
} satisfies Meta<typeof ChartSection>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

function TopPages() {
  const [list, setList] = useState<'top' | 'entry'>('top');
  return (
    <ChartSection
      title={
        <MetricPicker
          options={[
            { value: 'top', label: 'Top pages' },
            { value: 'entry', label: 'Entry pages' },
          ]}
          value={list}
          onValueChange={setList}
        />
      }
      actions={<RankedBarsColumnHeadings columns={COLUMNS} />}
    >
      <RankedBars items={PAGES} columns={COLUMNS} hideHeadings label="Top pages" />
    </ChartSection>
  );
}

/** A picker as the title, the list's number headings on the title row and a ranked list as the body, as on the WeldPanel overview. */
export const RankedList: Story = {
  name: 'Ranked list',
  render: () => <TopPages />,
};
