import { useState, type ReactNode } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { BarChart3, Clock, Euro, Percent, Users } from 'lucide-react';

import { AnalyticsOverview, AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import { AnalyticsRangePicker } from '@weldsuite/ui/components/analytics-range-picker';
import { AsOfStamp } from '@weldsuite/ui/components/as-of-stamp';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@weldsuite/ui/components/chart';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { KpiRow } from '@weldsuite/ui/components/kpi-row';
import { RankedBars } from '@weldsuite/ui/components/ranked-bars';
import { SectionCard } from '@weldsuite/ui/components/section-card';

const PRESETS = [
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'this_month', label: 'This month' },
];

const DATA = Array.from({ length: 30 }, (_, index) => ({
  day: `Nov ${index + 1}`,
  leads: 20 + ((index * 7) % 13) + index / 2,
  previous: 18 + ((index * 5) % 11) + index / 3,
}));

const CONFIG = {
  leads: { label: 'New leads', color: 'var(--chart-1)' },
  previous: { label: 'Previous period', color: 'var(--chart-2)' },
} satisfies ChartConfig;

function Chart() {
  return (
    <ChartContainer config={CONFIG} className="h-[240px] w-full">
      <AreaChart accessibilityLayer data={DATA}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
        <YAxis tickLine={false} axisLine={false} width={32} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <Area dataKey="previous" stroke="var(--color-previous)" fill="none" strokeDasharray="4 4" />
        <Area dataKey="leads" stroke="var(--color-leads)" fill="var(--color-leads)" fillOpacity={0.15} />
      </AreaChart>
    </ChartContainer>
  );
}

const SOURCES = [
  { key: 'web', label: 'Website', value: 480, display: '480' },
  { key: 'ref', label: 'Referral', value: 310, display: '310' },
  { key: 'ads', label: 'Ads', value: 190, display: '190' },
  { key: 'mail', label: 'Email', value: 120, display: '120' },
];

function Page({ notice = false, footer, extraSeries = false }: Readonly<{ notice?: boolean; footer?: ReactNode; extraSeries?: boolean }>) {
  const [range, setRange] = useState('last_30_days');
  const [compare, setCompare] = useState(true);
  return (
    <div className="h-[900px]">
      <AnalyticsOverview
        title="Analytics"
        description="How the pipeline did in the range."
        controls={
          <AnalyticsRangePicker
            value={range}
            onValueChange={setRange}
            presets={PRESETS}
            compare={compare}
            onCompareChange={setCompare}
          />
        }
        asOf={<AsOfStamp asOf={new Date().toISOString()} onRefresh={() => undefined} />}
        footer={footer}
        notice={notice ? <InfoBanner variant="warning">Your plan keeps 30 days of history, so the range starts later.</InfoBanner> : undefined}
        kpis={
          <KpiRow
            changeSuffix="vs previous period"
            items={[
              { key: 'a', label: 'New leads', value: '1,284', icon: Users, change: { direction: 'up', percent: 12.5, good: true } },
              { key: 'b', label: 'Won value', value: '€48,200.00', icon: Euro, change: { direction: 'down', percent: -3.1, good: false } },
              { key: 'c', label: 'Win rate', value: '24.5%', icon: Percent, change: { direction: 'flat', percent: 0, good: null } },
              { key: 'd', label: 'Sales cycle', value: '9 d 4 h', icon: Clock, change: { direction: 'down', percent: -20, good: true } },
            ]}
          />
        }
        series={
          <>
            <SectionCard title="New leads">
              <Chart />
            </SectionCard>
            <SectionCard title="Won deals">
              <Chart />
            </SectionCard>
            {extraSeries ? (
              <SectionCard title="Lost deals">
                <Chart />
              </SectionCard>
            ) : null}
          </>
        }
        breakdowns={
          <>
            <SectionCard title="Leads by source">
              <RankedBars items={SOURCES} />
            </SectionCard>
            <SectionCard title="Leads by owner">
              <RankedBars items={SOURCES.slice().reverse()} />
            </SectionCard>
            <SectionCard title="Won by stage">
              <RankedBars items={SOURCES.slice(0, 3)} />
            </SectionCard>
          </>
        }
      />
    </div>
  );
}

const meta = {
  title: 'Data Display/AnalyticsOverview',
  component: AnalyticsOverview,
  parameters: { layout: 'fullscreen' },
  args: { title: 'Analytics' },
} satisfies Meta<typeof AnalyticsOverview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { render: () => <Page /> };

/** An odd number of charts over time: the last one takes the whole row. */
export const OddSeries: Story = { render: () => <Page extraSeries /> };

/** The plan's history window cut the start of the range. */
export const WithNotice: Story = { render: () => <Page notice /> };

/** A quiet link under the page, such as the one to the cross-app dashboard. */
export const WithFooter: Story = {
  render: () => (
    <Page
      footer={
        <p className="text-sm text-muted-foreground">
          <a className="underline underline-offset-4 hover:text-foreground" href="#insights">
            See every app&apos;s numbers in WeldInsights
          </a>
        </p>
      }
    />
  ),
};

export const Loading: Story = {
  render: () => (
    <div className="h-[900px]">
      <AnalyticsOverview title="Analytics" empty={<AnalyticsOverviewSkeleton />} />
    </div>
  ),
};

export const Empty: Story = {
  render: () => (
    <div className="h-[600px]">
      <AnalyticsOverview
        title="Analytics"
        empty={<EmptyState icon={BarChart3} title="No numbers in this range" description="Pick a longer range or come back when there is activity." />}
      />
    </div>
  ),
};
