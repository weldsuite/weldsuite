import type { Meta, StoryObj } from '@storybook/react';

import { Heatmap } from '@weldsuite/ui/components/heatmap';

import { HeatmapPlayground } from './analytics-playgrounds';

const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hours = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);
/** Office hours on weekdays, quiet nights and weekends, with a repeatable wobble. */
const tickets = days.map((_, d) =>
  hours.map((__, h) => {
    const base = (h >= 8 && h <= 18 ? 0.7 : 0.08) * (d < 5 ? 1 : 0.25) + 0.15 * Math.abs(Math.sin(d * 7 + h * 3.1));
    return Math.round(base * (h < 6 ? 0.3 : 1) * 42);
  }),
);

const meta = {
  title: 'Charts/Heatmap',
  component: Heatmap,
  parameters: {
    docs: {
      description: {
        component:
          'Counts by two dimensions, such as weekday by hour, as rounded cells in steps of one colour. A table underneath, so every count is read out; under the pointer a cell shows a card with its count.',
      },
    },
  },
  args: {
    rows: days,
    columns: hours,
    values: tickets,
    valueLabel: 'Tickets',
    legend: { less: 'Less', more: 'More' },
    caption: 'Tickets by weekday and hour',
  },
  decorators: [
    (Story, { parameters }) =>
      parameters.width === null ? (
        <Story />
      ) : (
        <div className="w-[720px]">
          <Story />
        </div>
      ),
  ],
} satisfies Meta<typeof Heatmap>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Shape the demo data from the settings row above it. */
export const Playground: Story = {
  render: () => <HeatmapPlayground />,
  parameters: { layout: 'fullscreen', width: null, controls: { disable: true } },
};

/** The Mondays of 26 weeks and a repeatable, uneven use on weekdays; the week isn't over yet. */
const mondays = Array.from({ length: 26 }, (_, w) =>
  new Date(Date.UTC(2026, 5, 29 + w * 7)).toLocaleDateString('en', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
);
const usage = days.map((_, d) =>
  mondays.map((__, w) => {
    if (w === 25 && d > 3) return null;
    const busy = Math.sin(w * 2.7 + d * 5.3);
    return d < 5 && busy > -0.2 ? Math.round(2 + (busy + 0.2) * 18) : 0;
  }),
);

/** `squares`: a day per square, a week per column. */
export const ActivityPerDay: Story = {
  name: 'Activity per day',
  args: {
    rows: days,
    columns: mondays,
    values: usage,
    squares: true,
    rowTicks: [0, 2, 4],
    columnTicks: [1, 5, 10, 14, 18],
    valueLabel: 'Events',
    caption: 'Events per day',
    className: 'max-w-md',
  },
};

export const TicketsByHour: Story = {
  name: 'Tickets by hour',
};

export const WithoutKey: Story = {
  name: 'Without key',
  args: { legend: undefined, color: 'var(--chart-4)' },
};

export const NoData: Story = {
  name: 'No data',
  args: { values: days.map(() => hours.map(() => 0)) },
};

/** Weekly cohorts: how many people came back each week, the later cohorts with fewer weeks behind them. */
const cohorts: Array<{ name: string; size: number; counts: number[] }> = [
  { name: 'Oct 26, 2026', size: 2410, counts: [2410, 1398, 1084, 868, 771, 699] },
  { name: 'Nov 2, 2026', size: 2169, counts: [2169, 1215, 976, 737, 738] },
  { name: 'Nov 9, 2026', size: 2596, counts: [2596, 1376, 1090, 909] },
  { name: 'Nov 16, 2026', size: 3014, counts: [3014, 1477, 1326] },
  { name: 'Nov 23, 2026', size: 2516, counts: [2516, 1384] },
  { name: 'Nov 30, 2026', size: 1351, counts: [1351] },
];
const weeks = Array.from({ length: 6 }, (_, n) => `Week ${n}`);
const shares = cohorts.map((c) => weeks.map((_, n) => (c.counts[n] === undefined ? null : c.counts[n] / c.size)));
const average = weeks.map((_, n) => {
  const reached = shares.map((row) => row[n]).filter((share): share is number => share !== null);
  return reached.length === 0 ? null : reached.reduce((sum, share) => sum + share, 0) / reached.length;
});
const percent = (share: number) => `${Math.round(share * 100)}%`;

/**
 * `showValues`: a grid to read, as WeldPanel's retention. Each cell writes its
 * share, the columns are named above, the cohort size follows the cohort and
 * the average leads in bold. The weeks a cohort hasn't reached are blank.
 */
export const RetentionByCohort: Story = {
  name: 'Retention by cohort (values in the cells)',
  args: {
    showValues: true,
    rows: cohorts.map((c) => c.name),
    columns: weeks,
    values: shares,
    max: 1,
    formatValue: percent,
    valueLabel: 'Came back',
    rowLabel: 'Cohort',
    rowNote: { label: 'Users', values: cohorts.map((c) => c.size.toLocaleString('en-US')) },
    summary: { label: 'Average', values: average },
    cellTitle: (row, column) => `${row} · ${column}`,
    cellDetail: (row, column, share) =>
      `${percent(share)} · ${(cohorts[row]!.counts[column] ?? 0).toLocaleString('en-US')} of ${cohorts[row]!.size.toLocaleString('en-US')}`,
    legend: undefined,
    caption: 'Retention by weekly cohort',
  },
};
