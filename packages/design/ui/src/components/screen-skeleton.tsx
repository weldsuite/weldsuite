'use client';

/**
 * Screen skeletons: placeholders shaped like the screen that is loading, shown
 * while its code or its first data is still on the way, so the page appears in
 * its final layout and fills in instead of showing a spinner and then jumping.
 *
 * `ScreenSkeleton` is the root of every screen's skeleton: it announces
 * "Loading…" once to screen readers and hides the placeholders from them (and
 * from the keyboard). With `inline` it wraps one part of a screen that is
 * already drawn, such as a list under its real toolbar. The pieces inside match the library's page shells, so a
 * screen's skeleton is assembled from the same parts as the screen:
 *
 * | Screen part | Skeleton |
 * |---|---|
 * | `AppHeader` (module header bar) | `AppHeaderSkeleton` |
 * | `ListToolbar` | `ToolbarSkeleton` |
 * | `ListTable`, data grids | `TableSkeleton` |
 * | `DashboardPage` (title row) | `DashboardPageSkeleton`, `PageHeaderSkeleton` |
 * | `DetailPage`, `DetailHeader` | `DetailPageSkeleton`, `DetailHeaderSkeleton` |
 * | `PageTabs` | `TabsSkeleton` |
 * | `KpiGrid` of `KpiCard`s | `KpiGridSkeleton` |
 * | `SectionCard` | `SectionCardSkeleton` |
 * | A chart | `ChartSkeleton` |
 * | `FieldGrid` | `FieldGridSkeleton` |
 * | A form | `FormSkeleton` |
 * | `SettingsPage`, `SettingsSection`, `SettingRow` | `SettingsPageSkeleton`, `SettingsSectionSkeleton`, `SettingRowSkeleton` |
 * | `ListDetailLayout` (list + detail) | `SplitViewSkeleton` |
 * | A stacked list (feed, inbox, notifications) | `ListSkeleton` |
 * | A grid of cards | `CardGridSkeleton` |
 * | A board | `KanbanSkeleton` |
 * | A calendar | `CalendarSkeleton` |
 * | A timeline (Gantt) | `GanttSkeleton` |
 * | An activity history | `TimelineSkeleton` |
 * | A secondary nav column | `NavListSkeleton` |
 * | Paragraphs | `SkeletonText` |
 *
 * Every piece takes `className`. They hold no text and no data, so a screen's
 * skeleton can be rendered before anything about the screen is known (the
 * router shows it while the screen's code downloads).
 */

import * as React from 'react';
import { Card, CardContent, CardHeader } from '@weldsuite/ui/components/card';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import { cn } from '@weldsuite/ui/lib/utils';

/** The status text waits this long, so it is set after its live region exists and is announced. */
const ANNOUNCE_DELAY_MS = 100;

/** Varied bar widths, so placeholder text reads as words of different lengths, not a stripe. */
const TEXT_WIDTHS = ['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6', 'w-2/5', 'w-3/5'] as const;

function textWidth(index: number): string {
  return TEXT_WIDTHS[index % TEXT_WIDTHS.length] ?? 'w-1/2';
}

/** Stable keys for `count` placeholder items. */
function slots(count: number, prefix: string): string[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => `${prefix}-${i}`);
}

const InScreenSkeleton = React.createContext(false);

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

export interface ScreenSkeletonProps {
  children: React.ReactNode;
  /** Classes for the box that holds the placeholders (a flex column filling the screen). */
  className?: string;
  /** What screen readers hear. Defaults to the `loading` label of `UiLabelsProvider`. */
  label?: string;
  /**
   * For one part of a screen whose chrome is already drawn (a list under its
   * real toolbar, a tab's content): takes the size of its placeholders
   * instead of filling the content area.
   */
  inline?: boolean;
}

/**
 * The root of a screen's skeleton. It fills the content area as a flex column
 * (or, `inline`, sizes to its content), announces the loading state once, and
 * hides its placeholders from assistive technology and the keyboard. Nested
 * inside another `ScreenSkeleton` it only lays out its children, so composed
 * skeletons announce once.
 */
export function ScreenSkeleton({ children, className, label, inline = false }: Readonly<ScreenSkeletonProps>) {
  const nested = React.useContext(InScreenSkeleton);
  const labels = useUiLabels();
  const [announcement, setAnnouncement] = React.useState('');
  const text = label ?? labels.loading;

  React.useEffect(() => {
    if (nested) return;
    const timer = setTimeout(() => setAnnouncement(text), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [nested, text]);

  const box = inline ? 'min-w-0' : 'flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden';

  if (nested) {
    return (
      <div data-slot="screen-skeleton" className={cn(box, className)}>
        {children}
      </div>
    );
  }

  return (
    <div className={inline ? 'relative min-w-0' : 'relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden'}>
      <output className="sr-only">{announcement}</output>
      <InScreenSkeleton.Provider value>
        <div data-slot="screen-skeleton" aria-busy="true" aria-hidden="true" inert className={cn(box, className)}>
          {children}
        </div>
      </InScreenSkeleton.Provider>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/** Lines of placeholder text, the last one shorter, like a paragraph. */
export function SkeletonText({ lines = 3, className }: Readonly<{ lines?: number; className?: string }>) {
  return (
    <div className={cn('space-y-2', className)}>
      {slots(lines, 'line').map((slot, i) => (
        <Skeleton key={slot} className={cn('h-4', i === lines - 1 && lines > 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shell: module header, toolbar, tabs, nav column
// ---------------------------------------------------------------------------

/**
 * The module header bar (60px, desktop only): sidebar toggle, breadcrumb,
 * the centred search, and the buttons on the right.
 */
export function AppHeaderSkeleton({ className }: Readonly<{ className?: string }>) {
  return (
    <div className={cn('relative hidden h-[var(--app-header-height,60px)] shrink-0 items-center gap-2 border-b border-border px-4 md:flex', className)}>
      <Skeleton className="size-7 shrink-0" />
      <div className="mx-1 h-[19px] w-px shrink-0 bg-border" />
      <Skeleton className="h-4 w-20" />
      <Skeleton className="h-4 w-28" />
      <Skeleton className="absolute left-1/2 hidden h-8 w-[min(448px,30%)] -translate-x-1/2 lg:block" />
      <div className="ml-auto flex items-center gap-2">
        <Skeleton className="size-8" />
        <Skeleton className="h-8 w-24" />
      </div>
    </div>
  );
}

export interface ToolbarSkeletonProps {
  /** Filter or view pills on the left (desktop only). */
  filters?: number;
  /** Icon buttons on the right, before the search. */
  actions?: number;
  /** A search box (always visible on mobile, an icon on desktop). */
  search?: boolean;
  /** The primary "New …" button on the right. */
  create?: boolean;
  /** Extra placeholders at the start (a title, a period picker). */
  leading?: React.ReactNode;
  className?: string;
}

/** The toolbar above a list (`ListToolbar`, 53px): filters on the left, search and create on the right. */
export function ToolbarSkeleton({
  filters = 2,
  actions = 0,
  search = true,
  create = true,
  leading,
  className,
}: Readonly<ToolbarSkeletonProps>) {
  return (
    <div className={cn('flex h-[53px] shrink-0 items-center justify-between gap-2 border-b border-border px-3 md:px-4', className)}>
      <div className="flex min-w-0 items-center gap-2">
        {leading}
        {slots(filters, 'filter').map((slot, i) => (
          <Skeleton key={slot} className={cn('hidden h-8 md:block', i % 2 === 0 ? 'w-20' : 'w-24')} />
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {search && <Skeleton className="h-8 w-40 md:hidden" />}
        {slots(actions, 'action').map((slot) => (
          <Skeleton key={slot} className="size-8" />
        ))}
        {search && <Skeleton className="hidden size-8 md:block" />}
        {create && <Skeleton className="h-8 w-8 md:w-24" />}
      </div>
    </div>
  );
}

const TAB_WIDTHS = ['w-16', 'w-20', 'w-14'] as const;

/** A row of tabs (`PageTabs`) with the bottom rule; `size` as on `PageTabs`. */
export function TabsSkeleton({
  count = 4,
  size = 'default',
  className,
}: Readonly<{ count?: number; size?: 'default' | 'header'; className?: string }>) {
  return (
    <div className={cn('relative shrink-0', size === 'header' && 'pt-3', className)}>
      <div className="absolute inset-x-0 bottom-0 h-px bg-border" />
      <div className="flex items-center gap-2 pb-px">
        {slots(count, 'tab').map((slot, i) => (
          <div key={slot} className={cn('box-content flex h-7 items-center px-2', size === 'header' ? 'pb-3' : 'pb-2', i === 0 && '-ml-2')}>
            <Skeleton className={cn('h-4', TAB_WIDTHS[i % TAB_WIDTHS.length])} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A secondary navigation column: a heading, then icon + label items. */
export function NavListSkeleton({
  items = 8,
  heading = true,
  className,
}: Readonly<{ items?: number; heading?: boolean; className?: string }>) {
  return (
    <div className={cn('flex flex-col gap-1 p-3', className)}>
      {heading && <Skeleton className="mb-2 h-3 w-20" />}
      {slots(items, 'nav').map((slot, i) => (
        <div key={slot} className="flex h-8 items-center gap-2 px-2">
          <Skeleton className="size-4 shrink-0" />
          <Skeleton className={cn('h-3.5', textWidth(i))} />
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page shells
// ---------------------------------------------------------------------------

export interface PageHeaderSkeletonProps {
  /** A muted line under the title. */
  description?: boolean;
  /** Buttons on the right. */
  actions?: number;
  className?: string;
}

/** The title row of a `DashboardPage`: a `text-2xl` title, a description, buttons on the right. */
export function PageHeaderSkeleton({ description = true, actions = 1, className }: Readonly<PageHeaderSkeletonProps>) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-4', className)}>
      <div className="min-w-0 space-y-1">
        <Skeleton className="h-8 w-56 max-w-full" />
        {description && <Skeleton className="h-5 w-80 max-w-full" />}
      </div>
      {actions > 0 && (
        <div className="flex items-center gap-2">
          {slots(actions, 'action').map((slot, i) => (
            <Skeleton key={slot} className={cn('h-9', i === actions - 1 ? 'w-28' : 'w-24')} />
          ))}
        </div>
      )}
    </div>
  );
}

export interface DashboardPageSkeletonProps extends PageHeaderSkeletonProps {
  children?: React.ReactNode;
  /** Classes for the centred content column, as on `DashboardPage`. */
  contentClassName?: string;
}

/** A `DashboardPage`: the title row, then the content, centred up to 1600px. */
export function DashboardPageSkeleton({
  description,
  actions,
  children,
  className,
  contentClassName,
}: Readonly<DashboardPageSkeletonProps>) {
  return (
    <div className={cn('h-full overflow-hidden', className)}>
      <div className={cn('container mx-auto max-w-[1600px] space-y-6 p-6', contentClassName)}>
        <PageHeaderSkeleton description={description} actions={actions} />
        {children}
      </div>
    </div>
  );
}

/** The padded body of a record page (`DetailPage`). */
export function DetailPageSkeleton({ children, className }: Readonly<{ children?: React.ReactNode; className?: string }>) {
  return <div className={cn('h-full space-y-6 overflow-hidden p-6', className)}>{children}</div>;
}

export interface DetailHeaderSkeletonProps {
  /** A back button before everything else. */
  back?: boolean;
  /** An avatar (rounded square) or a small icon before the title. */
  leading?: 'avatar' | 'icon' | 'none';
  /** Badges after the title. */
  badges?: number;
  /** A muted line under the title. */
  subtitle?: boolean;
  /** Buttons on the right. */
  actions?: number;
  className?: string;
}

/** The title row of a record page (`DetailHeader`). */
export function DetailHeaderSkeleton({
  back = false,
  leading = 'none',
  badges = 1,
  subtitle = true,
  actions = 2,
  className,
}: Readonly<DetailHeaderSkeletonProps>) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-4', className)}>
      <div className={cn('flex min-w-0 items-start', back && leading === 'none' ? 'gap-3' : 'gap-4')}>
        {back && <Skeleton className="mt-0.5 size-8 shrink-0" />}
        {leading === 'avatar' && <Skeleton className="size-12 shrink-0 rounded-[32%]" />}
        {leading === 'icon' && <Skeleton className="size-10 shrink-0 rounded-lg" />}
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-8 w-56 max-w-full" />
            {slots(badges, 'badge').map((slot) => (
              <Skeleton key={slot} className="h-5 w-16 rounded-full" />
            ))}
          </div>
          {subtitle && <Skeleton className="h-5 w-64 max-w-full" />}
        </div>
      </div>
      {actions > 0 && (
        <div className="flex items-center gap-2">
          {slots(actions, 'action').map((slot, i) => (
            <Skeleton key={slot} className={cn('h-9', i === actions - 1 ? 'w-24' : 'w-9')} />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data: tables, lists, grids, boards
// ---------------------------------------------------------------------------

export interface TableSkeletonProps {
  /** Columns after the first (name) column. Hidden on mobile. */
  columns?: number;
  rows?: number;
  /** An avatar or icon in the first column. */
  avatar?: boolean;
  /** A checkbox before the first column. */
  checkbox?: boolean;
  /** The row of column headings. */
  header?: boolean;
  /** Compact rows, as `ListTable`'s `dense`. */
  dense?: boolean;
  /** A trailing actions column. */
  rowActions?: boolean;
  className?: string;
}

/** A `ListTable` or data grid: a row of column headings, then rows. */
export function TableSkeleton({
  columns = 4,
  rows = 10,
  avatar = true,
  checkbox = false,
  header = true,
  dense = false,
  rowActions = false,
  className,
}: Readonly<TableSkeletonProps>) {
  const columnSlots = slots(columns, 'col');
  return (
    <div className={cn('min-h-0 flex-1 overflow-hidden', className)}>
      {header && (
        <div className="flex h-[35px] items-center gap-4 border-b border-border/70 px-4">
          {checkbox && <Skeleton className="size-4 shrink-0 rounded-[4px]" />}
          <div className="min-w-0 flex-1">
            <Skeleton className="h-3 w-20" />
          </div>
          {columnSlots.map((slot) => (
            <div key={slot} className="hidden w-28 shrink-0 md:block">
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
          {rowActions && <div className="w-[40px] shrink-0" />}
        </div>
      )}
      {slots(rows, 'row').map((rowSlot, rowIndex) => (
        <div
          key={rowSlot}
          className={cn('flex items-center gap-4 border-b border-border/70 px-4', dense ? 'py-2' : 'py-3')}
        >
          {checkbox && <Skeleton className="size-4 shrink-0 rounded-[4px]" />}
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {avatar && <Skeleton className={cn('shrink-0 rounded-[32%]', dense ? 'size-6' : 'size-7')} />}
            <Skeleton className={cn('h-4 max-w-60', textWidth(rowIndex))} />
          </div>
          {columnSlots.map((slot, columnIndex) => (
            <div key={slot} className="hidden w-28 shrink-0 md:block">
              <Skeleton className={cn('h-4', textWidth(rowIndex + columnIndex + 1))} />
            </div>
          ))}
          {rowActions && <Skeleton className="size-7 shrink-0" />}
        </div>
      ))}
    </div>
  );
}

export interface ListSkeletonProps {
  rows?: number;
  /** An avatar or icon at the start of each row. */
  avatar?: boolean;
  /** Text lines per row (1 to 3). */
  lines?: number;
  /** A short value at the end of the first line (a time, a count). */
  meta?: boolean;
  className?: string;
}

/** A stacked list (inbox, feed, notifications): avatar, a title line and a preview line. */
export function ListSkeleton({ rows = 8, avatar = true, lines = 2, meta = true, className }: Readonly<ListSkeletonProps>) {
  return (
    <div className={cn('min-h-0 flex-1 overflow-hidden', className)}>
      {slots(rows, 'row').map((slot, i) => (
        <div key={slot} className="flex items-start gap-2.5 border-b border-border/70 px-4 py-3">
          {avatar && <Skeleton className="mt-0.5 size-8 shrink-0 rounded-[10px]" />}
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className={cn('h-3.5', i % 2 === 0 ? 'w-32' : 'w-40')} />
              {meta && <Skeleton className="h-3 w-10 shrink-0" />}
            </div>
            {lines > 1 && <Skeleton className={cn('h-3.5 max-w-full', i % 2 === 0 ? 'w-56' : 'w-48')} />}
            {lines > 2 && <Skeleton className="h-3 w-full max-w-[260px]" />}
          </div>
        </div>
      ))}
    </div>
  );
}

export interface CardGridSkeletonProps {
  count?: number;
  /** A picture or preview at the top of each card. */
  media?: boolean;
  /** An icon next to each card's title. */
  icon?: boolean;
  /** Text lines under the title. */
  lines?: number;
  /** Grid classes; defaults to 1, 2 and 3 columns by width. */
  className?: string;
}

/** A grid of cards (apps, projects, templates, files). */
export function CardGridSkeleton({ count = 6, media = false, icon = true, lines = 2, className }: Readonly<CardGridSkeletonProps>) {
  return (
    <div className={cn('grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3', className)}>
      {slots(count, 'card').map((slot, i) => (
        <div key={slot} className="space-y-3 rounded-lg border bg-card p-4">
          {media && <Skeleton className="aspect-video w-full" />}
          <div className="flex items-center gap-3">
            {icon && <Skeleton className="size-9 shrink-0 rounded-lg" />}
            <Skeleton className={cn('h-4', textWidth(i))} />
          </div>
          {lines > 0 && <SkeletonText lines={lines} />}
        </div>
      ))}
    </div>
  );
}

/** A board: columns of cards. */
export function KanbanSkeleton({
  columns = 4,
  cards = 3,
  className,
}: Readonly<{ columns?: number; cards?: number; className?: string }>) {
  return (
    <div className={cn('flex min-h-0 flex-1 gap-3 overflow-hidden p-4', className)}>
      {slots(columns, 'column').map((columnSlot, columnIndex) => (
        <div key={columnSlot} className="flex w-72 shrink-0 flex-col gap-2 rounded-lg bg-muted/40 p-2">
          <div className="flex items-center justify-between px-1 py-1">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-6" />
          </div>
          {slots(Math.max(1, cards - (columnIndex % 2)), 'card').map((cardSlot, cardIndex) => (
            <div key={cardSlot} className="space-y-2 rounded-md border bg-background p-3">
              <Skeleton className={cn('h-4', textWidth(columnIndex + cardIndex))} />
              <Skeleton className="h-3 w-1/2" />
              <div className="flex items-center justify-between pt-1">
                <Skeleton className="h-5 w-14 rounded-full" />
                <Skeleton className="size-6 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A calendar: a month grid, or a week with an hour column. */
export function CalendarSkeleton({ view = 'month', className }: Readonly<{ view?: 'month' | 'week'; className?: string }>) {
  const days = slots(7, 'day');
  if (view === 'week') {
    return (
      <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', className)}>
        <div className="flex border-b">
          <div className="w-14 shrink-0" />
          {days.map((slot) => (
            <div key={slot} className="flex flex-1 flex-col items-center gap-1 border-l py-2">
              <Skeleton className="h-3 w-8" />
              <Skeleton className="size-7 rounded-full" />
            </div>
          ))}
        </div>
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="w-14 shrink-0 space-y-[2.75rem] pt-3">
            {slots(10, 'hour').map((slot) => (
              <Skeleton key={slot} className="ml-auto mr-2 h-3 w-8" />
            ))}
          </div>
          {days.map((slot, i) => (
            <div key={slot} className="relative flex-1 border-l">
              {i % 2 === 0 && <Skeleton className="absolute inset-x-1 top-16 h-14" />}
              {i % 3 === 1 && <Skeleton className="absolute inset-x-1 top-48 h-20" />}
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', className)}>
      <div className="grid grid-cols-7 border-b">
        {days.map((slot) => (
          <div key={slot} className="flex justify-center py-2">
            <Skeleton className="h-3 w-8" />
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-5">
        {slots(35, 'cell').map((slot, i) => (
          <div key={slot} className="space-y-1.5 border-b border-r p-1.5">
            <Skeleton className="size-5 rounded-full" />
            {i % 4 === 1 && <Skeleton className="h-4 w-full" />}
            {i % 6 === 2 && <Skeleton className="h-4 w-3/4" />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A timeline chart (Gantt): a task column and bars across the dates. */
export function GanttSkeleton({ rows = 10, className }: Readonly<{ rows?: number; className?: string }>) {
  return (
    <div className={cn('flex min-h-0 flex-1 overflow-hidden', className)}>
      <div className="w-64 shrink-0 border-r">
        <div className="flex h-10 items-center border-b px-3">
          <Skeleton className="h-3 w-20" />
        </div>
        {slots(rows, 'task').map((slot, i) => (
          <div key={slot} className="flex h-9 items-center gap-2 border-b border-border/70 px-3">
            <Skeleton className="size-4 shrink-0" />
            <Skeleton className={cn('h-3.5', textWidth(i))} />
          </div>
        ))}
      </div>
      <div className="min-w-0 flex-1 overflow-hidden">
        <div className="flex h-10 items-center gap-10 border-b px-4">
          {slots(8, 'date').map((slot) => (
            <Skeleton key={slot} className="h-3 w-12 shrink-0" />
          ))}
        </div>
        {slots(rows, 'bar').map((slot, i) => (
          <div key={slot} className="flex h-9 items-center border-b border-border/70">
            <Skeleton className="h-5" style={{ marginLeft: `${(i * 7) % 45}%`, width: `${18 + ((i * 11) % 25)}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** An activity history: a dot and a line or two per entry. */
export function TimelineSkeleton({ items = 5, className }: Readonly<{ items?: number; className?: string }>) {
  return (
    <div className={cn('space-y-5', className)}>
      {slots(items, 'entry').map((slot, i) => (
        <div key={slot} className="flex gap-3">
          <Skeleton className="size-7 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5 pt-0.5">
            <Skeleton className={cn('h-3.5', textWidth(i))} />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cards, charts, fields, forms
// ---------------------------------------------------------------------------

/** The KPI tiles at the top of a dashboard (`KpiGrid` of `KpiCard`s). */
export function KpiGridSkeleton({ count = 4, className }: Readonly<{ count?: number; className?: string }>) {
  return (
    <div className={cn('grid gap-4 sm:grid-cols-2 lg:grid-cols-4', className)}>
      {slots(count, 'kpi').map((slot) => (
        <Card key={slot} className="h-full">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="size-4" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-8 w-16" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export interface SectionCardSkeletonProps {
  /** A muted line under the title. */
  description?: boolean;
  /** A button at the right of the title row. */
  action?: boolean;
  /** The card's content; defaults to lines of text. */
  children?: React.ReactNode;
  /** Text lines when there are no `children`. */
  lines?: number;
  className?: string;
  contentClassName?: string;
}

/** A titled card (`SectionCard`). */
export function SectionCardSkeleton({
  description = false,
  action = false,
  children,
  lines = 3,
  className,
  contentClassName,
}: Readonly<SectionCardSkeletonProps>) {
  return (
    <Card className={className}>
      <CardHeader
        className={cn(
          'flex flex-row flex-wrap justify-between gap-x-4 gap-y-2 space-y-0 pb-3',
          description ? 'items-start' : 'items-center',
        )}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <Skeleton className="h-4 w-40" />
          {description && <Skeleton className="h-4 w-64 max-w-full" />}
        </div>
        {action && <Skeleton className={cn('h-8 w-24', !description && '-my-2')} />}
      </CardHeader>
      <CardContent className={contentClassName}>{children ?? <SkeletonText lines={lines} />}</CardContent>
    </Card>
  );
}

const BAR_HEIGHTS = ['45%', '70%', '55%', '85%', '60%', '40%', '75%', '90%', '50%', '65%', '80%', '35%'];

/** A chart's plot area: bars, a solid block (line and area charts) or a donut. */
export function ChartSkeleton({
  variant = 'bars',
  height = 240,
  className,
}: Readonly<{ variant?: 'bars' | 'block' | 'donut'; height?: number; className?: string }>) {
  if (variant === 'donut') {
    return (
      <div className={cn('flex items-center justify-center', className)} style={{ height }}>
        <div
          className="aspect-square h-[80%] rounded-full border-[28px] border-accent forced-colors:border-[GrayText] motion-safe:animate-pulse"
        />
      </div>
    );
  }
  if (variant === 'block') {
    return <Skeleton className={cn('w-full', className)} style={{ height }} />;
  }
  return (
    <div className={cn('flex items-end gap-2 border-b border-border/70', className)} style={{ height }}>
      {BAR_HEIGHTS.map((barHeight) => (
        <Skeleton key={barHeight} className="flex-1 rounded-b-none" style={{ height: barHeight }} />
      ))}
    </div>
  );
}

/** A read-only label/value grid (`FieldGrid`). */
export function FieldGridSkeleton({
  rows = 6,
  columns = 2,
  className,
}: Readonly<{ rows?: number; columns?: 1 | 2 | 3; className?: string }>) {
  return (
    <div
      className={cn(
        'grid gap-x-6 gap-y-4',
        columns === 2 && 'sm:grid-cols-2',
        columns === 3 && 'sm:grid-cols-2 lg:grid-cols-3',
        className,
      )}
    >
      {slots(rows, 'field').map((slot, i) => (
        <div key={slot} className="space-y-1.5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className={cn('h-4', textWidth(i))} />
        </div>
      ))}
    </div>
  );
}

/** A form: labelled fields, then the buttons. */
export function FormSkeleton({
  fields = 4,
  actions = true,
  className,
}: Readonly<{ fields?: number; actions?: boolean; className?: string }>) {
  return (
    <div className={cn('space-y-5', className)}>
      {slots(fields, 'field').map((slot, i) => (
        <div key={slot} className="space-y-2">
          <Skeleton className={cn('h-4', i % 2 === 0 ? 'w-24' : 'w-32')} />
          <Skeleton className={cn('w-full', i === fields - 1 && fields > 2 ? 'h-20' : 'h-9')} />
        </div>
      ))}
      {actions && (
        <div className="flex justify-end gap-2 pt-1">
          <Skeleton className="h-9 w-20" />
          <Skeleton className="h-9 w-24" />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/** One labelled setting with its control on the right (`SettingRow`). */
export function SettingRowSkeleton({
  control = 'switch',
  className,
}: Readonly<{ control?: 'switch' | 'select' | 'button'; className?: string }>) {
  return (
    <div className={cn('flex items-center justify-between gap-6', className)}>
      <div className="min-w-0 flex-1 space-y-1.5">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      {control === 'switch' && <Skeleton className="h-5 w-9 shrink-0 rounded-full" />}
      {control === 'select' && <Skeleton className="h-9 w-40 shrink-0" />}
      {control === 'button' && <Skeleton className="h-8 w-20 shrink-0" />}
    </div>
  );
}

/** A titled group of settings (`SettingsSection`); defaults to setting rows. */
export function SettingsSectionSkeleton({
  rows = 3,
  children,
  className,
}: Readonly<{ rows?: number; children?: React.ReactNode; className?: string }>) {
  return (
    <div className={cn('space-y-4', className)}>
      <div className="space-y-1.5">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="space-y-4">
        {children ??
          slots(rows, 'setting').map((slot, i) => (
            <SettingRowSkeleton key={slot} control={i % 3 === 2 ? 'select' : 'switch'} />
          ))}
      </div>
    </div>
  );
}

/** A `SettingsPage`: the header with its Save button, then sections in a `max-w-2xl` column. */
export function SettingsPageSkeleton({
  sections = 2,
  rows = 3,
  children,
  className,
}: Readonly<{ sections?: number; rows?: number; children?: React.ReactNode; className?: string }>) {
  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)}>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3">
        <div className="min-w-0 space-y-1.5">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <Skeleton className="h-8 w-16" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className="mx-auto max-w-2xl space-y-10 px-4 py-10">
          {children ?? slots(sections, 'section').map((slot) => <SettingsSectionSkeleton key={slot} rows={rows} />)}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Split view
// ---------------------------------------------------------------------------

export interface SplitViewSkeletonProps {
  /** The list column; defaults to a toolbar and a stacked list. */
  list?: React.ReactNode;
  /** The detail pane (desktop only); defaults to an empty, centred placeholder. */
  detail?: React.ReactNode;
  /** The list column's width on desktop, as on `ListDetailLayout`. */
  listWidth?: number;
  className?: string;
}

/** A list beside a detail pane (`ListDetailLayout`): inbox, chat, tickets. */
export function SplitViewSkeleton({ list, detail, listWidth = 420, className }: Readonly<SplitViewSkeletonProps>) {
  return (
    <div className={cn('flex min-h-0 w-full flex-1 overflow-hidden', className)}>
      <div
        className="flex w-full flex-col overflow-hidden md:w-[var(--list-width)] md:shrink-0 md:border-r"
        style={{ '--list-width': `${listWidth}px` } as React.CSSProperties}
      >
        {list ?? (
          <>
            <ToolbarSkeleton filters={1} create={false} />
            <ListSkeleton rows={9} lines={3} />
          </>
        )}
      </div>
      <div className="hidden min-w-0 flex-1 overflow-hidden md:flex">
        {detail ?? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <Skeleton className="size-[120px] rounded-2xl" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-64" />
          </div>
        )}
      </div>
    </div>
  );
}
