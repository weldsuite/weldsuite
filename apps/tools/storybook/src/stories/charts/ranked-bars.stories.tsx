import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';

import { RankedBars, type RankedBarsItem } from '@weldsuite/ui/components/ranked-bars';

import { CUSTOMERS, Initial, RankedBarsPlayground } from './analytics-playgrounds';

const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const amounts = [21_400, 14_800, 11_200, 8_600, 6_300, 4_100, 3_200, 2_400];

const customers: RankedBarsItem[] = amounts.map((value, i) => ({
  key: CUSTOMERS[i],
  label: CUSTOMERS[i],
  value,
  display: money.format(value),
  icon: <Initial name={CUSTOMERS[i]} />,
}));

const pages: RankedBarsItem[] = [
  ['/pricing', 4_812],
  ['/', 3_920],
  ['/features/crm', 2_204],
  ['/blog/invoicing-tips', 1_310],
  ['/contact', 640],
].map(([label, value]) => ({ key: String(label), label: String(label), value: Number(value), display: Number(value).toLocaleString('en-GB') }));

const meta = {
  title: 'Charts/RankedBars',
  component: RankedBars,
  parameters: {
    docs: {
      description: {
        component:
          "A ranked list as on dub.co's analytics: the bar is a light tint behind each row, sized against the biggest. Hover a row for its share of the total.",
      },
    },
  },
  args: { items: customers.slice(0, 6), label: 'Top customers' },
  decorators: [
    (Story, { parameters }) =>
      parameters.width === null ? (
        <Story />
      ) : (
        <div className="w-[420px]">
          <Story />
        </div>
      ),
  ],
} satisfies Meta<typeof RankedBars>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Shape the demo data from the settings row above it. */
export const Playground: Story = {
  render: () => <RankedBarsPlayground />,
  parameters: { layout: 'fullscreen', width: null, controls: { disable: true } },
};

export const Customers: Story = {};

export const Pages: Story = {
  args: { items: pages, color: 'var(--chart-2)', label: 'Top pages' },
};

export const ClickableRows: Story = {
  name: 'Clickable rows',
  args: { onSelect: fn() },
};

/** The rows open what they stand for, but the "Other" row (everything past the top few) stays plain. */
export const OtherRowNotClickable: Story = {
  name: 'Other row not clickable',
  args: {
    items: [...pages, { key: 'Other', label: 'Other', value: 520, display: '520', selectable: false }],
    color: 'var(--chart-2)',
    label: 'Top pages',
    onSelect: fn(),
  },
};

export const ViewAll: Story = {
  name: 'View all',
  args: { items: customers, limit: 5, onShowAll: fn(), showAllLabel: 'View all' },
};

/**
 * With `columns`: a heading row and a second number per row, as WeldPanel's
 * top pages (pageviews next to the visitors that size the bars). A row the
 * page is filtered on is outlined.
 */
export const WithColumns: Story = {
  name: 'With columns',
  args: {
    columns: { value: 'Visitors', secondary: 'Pageviews' },
    onSelect: fn(),
    items: [
      ['/', 9_487, 32_953],
      ['/pricing', 4_913, 16_723],
      ['/features/crm', 2_510, 8_875],
      ['/signup', 2_295, 7_540],
      ['/features/helpdesk', 2_209, 7_953],
    ].map(([page, visitors, views], i) => ({
      key: String(page),
      label: String(page),
      value: Number(visitors),
      display: Number(visitors).toLocaleString('en-GB'),
      secondary: Number(views).toLocaleString('en-GB'),
      selected: i === 1,
    })),
  },
};

export const Loading: Story = {
  args: { loading: true, columns: { value: 'Visitors', secondary: 'Pageviews' } },
};

export const Empty: Story = {
  args: { items: [], emptyText: 'No data for this period.', columns: { value: 'Visitors' } },
};

const questions: RankedBarsItem[] = [
  ['1. What is your name?', 48, '2 (4%)'],
  ['2. Which day suits you?', 46, '9 (20%)'],
  ['3. Anything we should know?', 37, '1 (3%)'],
].map(([label, value, left]) => ({ key: String(label), label: String(label), value: Number(value), display: String(value), secondary: String(left) }));

/** A funnel's steps stay in their own order, and are no parts of a total: `keepOrder`, no share on hover. */
export const KeepOrder: Story = {
  args: { items: questions, keepOrder: true, formatShare: null, columns: { label: 'Question', secondary: 'Left here', value: 'Reached' }, label: 'Where people drop off' },
};
