import type { Meta, StoryObj } from '@storybook/react';

import {
  AppHeaderSkeleton,
  CalendarSkeleton,
  CardGridSkeleton,
  ChartSkeleton,
  DashboardPageSkeleton,
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  FieldGridSkeleton,
  FormSkeleton,
  GanttSkeleton,
  KanbanSkeleton,
  KpiGridSkeleton,
  ListSkeleton,
  NavListSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SettingsPageSkeleton,
  SkeletonText,
  SplitViewSkeleton,
  TableSkeleton,
  TabsSkeleton,
  TimelineSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';

const meta = {
  title: 'Feedback/ScreenSkeleton',
  component: ScreenSkeleton,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="flex h-[720px] w-full flex-col overflow-hidden bg-background">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ScreenSkeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A list screen: the module header, a `ListToolbar` and a `ListTable`. */
export const ListScreen: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton>
      <AppHeaderSkeleton />
      <ToolbarSkeleton filters={3} actions={1} />
      <TableSkeleton columns={5} rows={12} />
    </ScreenSkeleton>
  ),
};

/** A dashboard: title row, KPI tiles, chart cards. */
export const Dashboard: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={2}>
        <KpiGridSkeleton />
        <div className="grid gap-4 lg:grid-cols-2">
          <SectionCardSkeleton action>
            <ChartSkeleton />
          </SectionCardSkeleton>
          <SectionCardSkeleton>
            <ChartSkeleton variant="donut" />
          </SectionCardSkeleton>
        </div>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  ),
};

/** A record page: back button, avatar, tabs, fields and an activity history. */
export const RecordPage: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton back leading="avatar" badges={2} />
        <TabsSkeleton count={5} />
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <SectionCardSkeleton>
            <FieldGridSkeleton rows={8} />
          </SectionCardSkeleton>
          <SectionCardSkeleton>
            <TimelineSkeleton />
          </SectionCardSkeleton>
        </div>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  ),
};

/** A settings page: header with Save, then sections of setting rows. */
export const Settings: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton>
      <SettingsPageSkeleton sections={3} />
    </ScreenSkeleton>
  ),
};

/** A list beside a detail pane (inbox, chat, tickets). */
export const SplitView: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton>
      <SplitViewSkeleton />
    </ScreenSkeleton>
  ),
};

export const Board: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <KanbanSkeleton columns={5} cards={4} />
    </ScreenSkeleton>
  ),
};

export const MonthCalendar: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} search={false} />
      <CalendarSkeleton />
    </ScreenSkeleton>
  ),
};

export const WeekCalendar: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} search={false} />
      <CalendarSkeleton view="week" />
    </ScreenSkeleton>
  ),
};

export const Timeline: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <GanttSkeleton />
    </ScreenSkeleton>
  ),
};

/** A grid of cards, beside a secondary nav column. */
export const CardGrid: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton className="flex-row">
      <NavListSkeleton className="w-56 shrink-0 border-r" />
      <div className="min-w-0 flex-1 p-6">
        <CardGridSkeleton count={9} media />
      </div>
    </ScreenSkeleton>
  ),
};

/** A form and a stacked list, side by side. */
export const FormAndList: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton className="flex-row gap-6 p-6">
      <div className="w-full max-w-md">
        <FormSkeleton fields={5} />
      </div>
      <div className="min-w-0 flex-1 rounded-lg border">
        <ListSkeleton rows={6} />
      </div>
    </ScreenSkeleton>
  ),
};

export const Text: Story = {
  args: { children: null },
  render: () => (
    <ScreenSkeleton className="max-w-xl p-6">
      <SkeletonText lines={4} />
    </ScreenSkeleton>
  ),
};

/** One part of a screen that is already drawn (`inline`): the real heading stays, the list under it is the skeleton. */
export const Inline: Story = {
  args: { children: null },
  render: () => (
    <div className="max-w-2xl space-y-4 p-6">
      <h2 className="text-lg font-semibold">Domains</h2>
      <ScreenSkeleton inline className="rounded-lg border">
        <ListSkeleton rows={4} />
      </ScreenSkeleton>
    </div>
  ),
};
