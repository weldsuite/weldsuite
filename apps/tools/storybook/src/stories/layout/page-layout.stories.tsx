import type { Meta, StoryObj } from '@storybook/react';
import { Clock, Download, Palmtree, Users } from 'lucide-react';

import { DashboardPage, DetailHeader, DetailPage, PageColumn, TabBody } from '@weldsuite/ui/components/page-layout';
import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { FieldGrid } from '@weldsuite/ui/components/field-grid';
import { KpiCard, KpiGrid } from '@weldsuite/ui/components/kpi-card';
import { ListToolbar } from '@weldsuite/ui/components/list-toolbar';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { EmptyText } from '@weldsuite/ui/components/empty-state';

const meta = {
  title: 'Layout/PageLayout',
  component: DashboardPage,
  parameters: { layout: 'fullscreen' },
  args: {
    title: 'WeldHR',
    children: null,
  },
} satisfies Meta<typeof DashboardPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** `DashboardPage` + `KpiGrid` + `SectionCard`: a module's overview. */
export const Dashboard: Story = {
  render: () => (
    <div className="h-[640px] bg-muted/30">
      <DashboardPage
        title="WeldHR"
        description="Who is in, who is out, and what needs your attention."
        actions={
          <Button variant="outline" size="sm">
            <Download className="mr-2 h-4 w-4" />
            Export
          </Button>
        }
      >
        <KpiGrid>
          <KpiCard label="Headcount" value={48} icon={Users} />
          <KpiCard label="Clocked in today" value={31} icon={Clock} />
          <KpiCard label="On leave today" value={3} icon={Palmtree} />
          <KpiCard label="Open requests" value={5} tone="warning" hint="2 waiting longer than 3 days" />
        </KpiGrid>
        <div className="grid gap-6 lg:grid-cols-2">
          <SectionCard title="Upcoming leave">
            <EmptyText>Nobody is on leave in the next two weeks.</EmptyText>
          </SectionCard>
          <SectionCard title="Birthdays">
            <EmptyText>No birthdays this month.</EmptyText>
          </SectionCard>
        </div>
      </DashboardPage>
    </div>
  ),
};

/** `DetailPage` + `DetailHeader` + `FieldGrid`: a record page. */
export const RecordPage: Story = {
  render: () => (
    <div className="h-[520px]">
      <DetailPage>
        <DetailHeader
          onBack={() => undefined}
          leading={
            <Avatar className="h-12 w-12">
              <AvatarFallback>JD</AvatarFallback>
            </Avatar>
          }
          title="Jane Doe"
          badges={<Badge variant="success">Active</Badge>}
          subtitle="Product designer · Amsterdam"
          actions={
            <>
              <Button variant="outline" size="sm">
                Edit
              </Button>
              <Button size="sm">Request leave</Button>
            </>
          }
        />
        <SectionCard title="Details">
          <FieldGrid
            fields={[
              { label: 'Email', value: 'jane@acme.com' },
              { label: 'Start date', value: '3 March 2024' },
              { label: 'Manager', value: 'Sam Lee' },
              { label: 'Contract', value: null },
            ]}
          />
        </SectionCard>
      </DetailPage>
    </div>
  ),
};

export const HeaderOnly: Story = {
  render: () => (
    <div className="w-[720px] p-6">
      <DetailHeader title="Spring outreach" badges={<Badge variant="secondary">Draft</Badge>} subtitle="3 steps · 240 prospects" />
    </div>
  ),
};

/** `TabBody` pads a tab section that is not a full-bleed list. */
export const TabSection: Story = {
  render: () => (
    <div className="w-[720px] border">
      <TabBody>
        <SectionCard title="Notes">
          <p className="text-sm">Prefers to be contacted by email.</p>
        </SectionCard>
      </TabBody>
    </div>
  ),
};

/** `PageColumn` centres a chart page (WeldBooks dashboard, WeldFlow reports) at up to 1280px. */
export const ChartPageColumn: Story = {
  render: () => (
    <div className="bg-muted/30">
      <PageColumn className="space-y-6 py-6">
        <h1 className="text-2xl font-semibold">Revenue report</h1>
        <div className="grid gap-4 md:grid-cols-2">
          <SectionCard title="Revenue by month">
            <div className="h-[200px] rounded-md bg-muted" />
          </SectionCard>
          <SectionCard title="Open invoices">
            <div className="h-[200px] rounded-md bg-muted" />
          </SectionCard>
        </div>
      </PageColumn>
    </div>
  ),
};

/**
 * `PageColumn belowToolbar` under a `ListToolbar`, as on the WeldBooks and
 * WeldPanel overviews: 64px above the content on a wide page, the sides'
 * padding once the page is narrower than the column. Resize the canvas to see it.
 */
export const BelowToolbar: Story = {
  name: 'Below a toolbar',
  render: () => (
    <div className="flex h-[520px] flex-col border">
      <ListToolbar
        leading={
          <Button variant="outline" size="sm">
            Last 30 days
          </Button>
        }
      />
      <div className="flex-1 overflow-y-auto">
        <PageColumn belowToolbar className="space-y-6 pb-6">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="h-[160px] rounded-md bg-muted" />
            <div className="h-[160px] rounded-md bg-muted" />
          </div>
        </PageColumn>
      </div>
    </div>
  ),
};
