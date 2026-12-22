import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';

import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { MetricPicker } from '@weldsuite/ui/components/metric-picker';

const meta = {
  title: 'Data Display/FigureRow',
  component: FigureRow,
  parameters: {
    docs: {
      description: {
        component:
          'A row of figures without boxes, as under the WeldBooks dashboard chart: a title, the figure and one muted line. Four across on wide screens, or two for a narrow column.',
      },
    },
  },
  args: {
    items: [
      { key: 'cash', label: 'Cash balance', value: '€ 12.480,00', note: '2 bank accounts' },
      { key: 'receive', label: 'To receive', value: '€ 3.150,00', note: '€ 900,00 overdue', warn: true },
      { key: 'pay', label: 'To pay', value: '€ 1.240,00', note: '4 open bills' },
      { key: 'documents', label: 'Documents to process', value: '3', note: 'Waiting to be booked' },
    ],
  },
  decorators: [
    (Story) => (
      <div style={{ width: 1000 }} className="bg-background p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof FigureRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FourAcross: Story = { name: 'Four across' };

export const TwoInANarrowColumn: Story = {
  name: 'Two in a narrow column',
  args: {
    columns: 2,
    items: [
      { key: '30m', label: 'Active visitors', value: '47', note: 'In the last 30 minutes' },
      { key: '5m', label: 'Right now', value: '18', note: 'Active in the last 5 minutes' },
    ],
  },
  decorators: [
    (Story) => (
      <div style={{ width: 340 }}>
        <Story />
      </div>
    ),
  ],
};

export const Loading: Story = { args: { loading: true } };

/** Linked titles and an overdue note that links too: each is underlined on hover. */
export const WithLinks: Story = {
  name: 'With links',
  args: {
    items: [
      { key: 'cash', label: <a href="#banking">Cash balance</a>, value: '€ 12.480,00', note: '2 bank accounts' },
      {
        key: 'receive',
        label: <a href="#invoices">To receive</a>,
        value: '€ 3.150,00',
        note: <a href="#overdue">€ 900,00 overdue</a>,
        warn: true,
      },
      { key: 'pay', label: <a href="#bills">To pay</a>, value: '€ 1.240,00', note: '4 open bills' },
      { key: 'documents', label: <a href="#documents">Documents to process</a>, value: '3', note: 'Waiting to be booked' },
    ],
  },
};

/**
 * `columns="auto"`: the headline above a chart, each figure at its own width.
 * The first title picks the chart's metric; the figure it is compared with is muted.
 */
export const ChartHeadline: Story = {
  name: 'Chart headline',
  args: {
    columns: 'auto',
    items: [
      {
        key: 'current',
        label: (
          <MetricPicker
            options={[
              { value: 'revenue', label: 'Revenue' },
              { value: 'expenses', label: 'Expenses' },
            ]}
            value="revenue"
            onValueChange={fn()}
          />
        ),
        value: '€ 48.200,00',
        note: 'Jan – Oct 2026',
      },
      { key: 'compare', label: 'Last year', value: '€ 41.900,00', note: 'Jan – Oct 2025', tone: 'muted' },
    ],
  },
};

/** Figures that pick a signal: the picked one is underlined on the line under the row. */
export const Picking: Story = {
  args: {
    columns: 5,
    selected: 'dead',
    onSelect: fn(),
    label: 'Signals',
    items: [
      { key: 'rage', label: 'Rage clicks', value: '1,049', note: '+12% vs the period before', warn: true },
      { key: 'dead', label: 'Dead clicks', value: '2,562', note: '−4% vs the period before' },
      { key: 'quickback', label: 'Quick backs', value: '1,442', note: '+3% vs the period before', warn: true },
      { key: 'scroll', label: 'Excessive scrolling', value: '670', note: 'None the period before' },
      { key: 'errors', label: 'Errors', value: '860', note: '−18% vs the period before' },
    ],
  },
  decorators: [
    (Story) => (
      <div className="border-b px-4 pt-4">
        <Story />
      </div>
    ),
  ],
};

/**
 * `size="large"`: figures read from across a room, as on the WeldDesk
 * wallboard. Tones colour a breach red and a risk amber.
 */
export const Large: Story = {
  name: 'Large (wallboard)',
  args: {
    size: 'large',
    items: [
      { key: 'open', label: 'Open', value: '24' },
      { key: 'unassigned', label: 'Unassigned', value: '7' },
      { key: 'breached', label: 'SLA breached', value: '2', tone: 'destructive' },
      { key: 'atRisk', label: 'SLA at risk', value: '3', tone: 'warning' },
    ],
  },
};

/** `columns={3}`: six figures in half of a dashboard, two rows of three. */
export const ThreeAcross: Story = {
  name: 'Three across',
  args: {
    columns: 3,
    items: [
      { key: 'waiting', label: 'Calls waiting', value: '1', tone: 'warning' },
      { key: 'longest', label: 'Longest wait', value: '0:18' },
      { key: 'agents', label: 'Agents taking calls', value: '4' },
      { key: 'answered', label: 'Answered today', value: '7' },
      { key: 'missed', label: 'Missed today', value: '2' },
      { key: 'abandoned', label: 'Abandoned today', value: '2' },
    ],
  },
  decorators: [
    (Story) => (
      <div style={{ width: 560 }}>
        <Story />
      </div>
    ),
  ],
};
