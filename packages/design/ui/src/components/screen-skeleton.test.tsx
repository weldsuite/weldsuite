import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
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
  PageHeaderSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SettingRowSkeleton,
  SettingsPageSkeleton,
  SettingsSectionSkeleton,
  SkeletonText,
  SplitViewSkeleton,
  TableSkeleton,
  TabsSkeleton,
  TimelineSkeleton,
  ToolbarSkeleton,
} from './screen-skeleton';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The pulsing placeholder bars `Skeleton` draws. */
const bars = (container: HTMLElement) => container.querySelectorAll('[data-slot="skeleton"]').length;

describe('ScreenSkeleton', () => {
  it('announces loading once, after a short delay, and hides its placeholders', () => {
    vi.useFakeTimers();
    const { container } = render(
      <ScreenSkeleton>
        <SkeletonText />
      </ScreenSkeleton>,
    );
    const status = container.querySelector('output');
    expect(status?.textContent).toBe('');
    act(() => vi.advanceTimersByTime(100));
    expect(status?.textContent).toBe('Loading...');

    const box = container.querySelector('[data-slot="screen-skeleton"]');
    expect(box?.getAttribute('aria-hidden')).toBe('true');
    expect(box?.getAttribute('aria-busy')).toBe('true');
    expect(box?.hasAttribute('inert')).toBe(true);
    expect(box?.className).toContain('flex-1');
  });

  it('announces its own label', () => {
    vi.useFakeTimers();
    const { container } = render(
      <ScreenSkeleton label="Loading invoices">
        <SkeletonText />
      </ScreenSkeleton>,
    );
    act(() => vi.advanceTimersByTime(100));
    expect(container.querySelector('output')?.textContent).toBe('Loading invoices');
  });

  it('sizes to its content when inline', () => {
    const { container } = render(
      <ScreenSkeleton inline className="rounded-lg border">
        <ListSkeleton rows={2} />
      </ScreenSkeleton>,
    );
    const box = container.querySelector('[data-slot="screen-skeleton"]');
    expect(box?.className).not.toContain('flex-1');
    expect(box?.className).toContain('rounded-lg');
    expect(box?.parentElement?.className).toContain('relative min-w-0');
  });

  it('announces only once when skeletons are nested', () => {
    const { container } = render(
      <ScreenSkeleton>
        <ScreenSkeleton>
          <SkeletonText />
        </ScreenSkeleton>
        <ScreenSkeleton inline>
          <SkeletonText />
        </ScreenSkeleton>
      </ScreenSkeleton>,
    );
    expect(container.querySelectorAll('output')).toHaveLength(1);
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-slot="screen-skeleton"]')).toHaveLength(3);
  });
});

describe('skeleton pieces', () => {
  const pieces: Array<[string, ReactElement, number]> = [
    ['SkeletonText', <SkeletonText key="t" />, 3],
    ['SkeletonText, one line', <SkeletonText key="t1" lines={1} />, 1],
    ['SkeletonText, no lines', <SkeletonText key="t0" lines={0} />, 0],
    ['AppHeaderSkeleton', <AppHeaderSkeleton key="h" />, 6],
    ['ToolbarSkeleton', <ToolbarSkeleton key="tb" />, 5],
    [
      'ToolbarSkeleton, bare',
      <ToolbarSkeleton key="tb0" filters={0} actions={2} search={false} create={false} leading={<span />} />,
      2,
    ],
    ['TabsSkeleton', <TabsSkeleton key="tabs" count={5} />, 5],
    ['NavListSkeleton', <NavListSkeleton key="nav" items={3} />, 7],
    ['NavListSkeleton, no heading', <NavListSkeleton key="nav0" items={3} heading={false} />, 6],
    ['PageHeaderSkeleton', <PageHeaderSkeleton key="ph" actions={2} />, 4],
    ['PageHeaderSkeleton, bare', <PageHeaderSkeleton key="ph0" description={false} actions={0} />, 1],
    ['DashboardPageSkeleton', <DashboardPageSkeleton key="dp"><SkeletonText lines={2} /></DashboardPageSkeleton>, 5],
    ['DetailPageSkeleton', <DetailPageSkeleton key="dt"><SkeletonText lines={2} /></DetailPageSkeleton>, 2],
    ['DetailHeaderSkeleton', <DetailHeaderSkeleton key="dh" />, 5],
    ['DetailHeaderSkeleton, back', <DetailHeaderSkeleton key="dhb" back badges={0} subtitle={false} actions={0} />, 2],
    ['DetailHeaderSkeleton, avatar', <DetailHeaderSkeleton key="dha" back leading="avatar" />, 7],
    ['DetailHeaderSkeleton, icon', <DetailHeaderSkeleton key="dhi" leading="icon" badges={2} />, 7],
    ['TableSkeleton', <TableSkeleton key="tbl" columns={2} rows={3} />, 3 + 3 * 4],
    [
      'TableSkeleton, every option',
      <TableSkeleton key="tbla" columns={1} rows={2} avatar={false} checkbox header dense rowActions />,
      3 + 2 * 4,
    ],
    ['TableSkeleton, no header', <TableSkeleton key="tbln" columns={1} rows={2} header={false} />, 2 * 3],
    ['ListSkeleton', <ListSkeleton key="l" rows={2} />, 2 * 4],
    ['ListSkeleton, three lines', <ListSkeleton key="l3" rows={2} lines={3} avatar={false} meta={false} />, 2 * 3],
    ['ListSkeleton, one line', <ListSkeleton key="l1" rows={2} lines={1} />, 2 * 3],
    ['CardGridSkeleton', <CardGridSkeleton key="cg" count={2} />, 2 * 4],
    ['CardGridSkeleton, media', <CardGridSkeleton key="cgm" count={2} media icon={false} lines={0} />, 2 * 2],
    ['KanbanSkeleton', <KanbanSkeleton key="k" columns={2} cards={2} />, 2 * 2 + (2 + 1) * 4],
    ['CalendarSkeleton, month', <CalendarSkeleton key="cm" />, 7 + 35 + 9 + 6],
    ['CalendarSkeleton, week', <CalendarSkeleton key="cw" view="week" />, 7 * 2 + 10 + 4 + 2],
    ['GanttSkeleton', <GanttSkeleton key="g" rows={2} />, 1 + 2 * 2 + 8 + 2],
    ['TimelineSkeleton', <TimelineSkeleton key="tl" items={2} />, 2 * 3],
    ['KpiGridSkeleton', <KpiGridSkeleton key="kpi" count={2} />, 2 * 3],
    ['SectionCardSkeleton', <SectionCardSkeleton key="sc" />, 1 + 3],
    [
      'SectionCardSkeleton, description and action',
      <SectionCardSkeleton key="sca" description action lines={1} />,
      3 + 1,
    ],
    ['SectionCardSkeleton, children', <SectionCardSkeleton key="scc"><span /></SectionCardSkeleton>, 1],
    ['ChartSkeleton, bars', <ChartSkeleton key="cb" />, 12],
    ['ChartSkeleton, block', <ChartSkeleton key="cbl" variant="block" />, 1],
    ['ChartSkeleton, donut', <ChartSkeleton key="cd" variant="donut" />, 0],
    ['FieldGridSkeleton', <FieldGridSkeleton key="fg" rows={2} />, 2 * 2],
    ['FieldGridSkeleton, three columns', <FieldGridSkeleton key="fg3" rows={2} columns={3} />, 2 * 2],
    ['FieldGridSkeleton, one column', <FieldGridSkeleton key="fg1" rows={1} columns={1} />, 2],
    ['FormSkeleton', <FormSkeleton key="f" fields={3} />, 3 * 2 + 2],
    ['FormSkeleton, no actions', <FormSkeleton key="f0" fields={2} actions={false} />, 2 * 2],
    ['SettingRowSkeleton, switch', <SettingRowSkeleton key="srs" />, 3],
    ['SettingRowSkeleton, select', <SettingRowSkeleton key="srl" control="select" />, 3],
    ['SettingRowSkeleton, button', <SettingRowSkeleton key="srb" control="button" />, 3],
    ['SettingsSectionSkeleton', <SettingsSectionSkeleton key="ss" rows={3} />, 2 + 3 * 3],
    ['SettingsSectionSkeleton, children', <SettingsSectionSkeleton key="ssc"><span /></SettingsSectionSkeleton>, 2],
    ['SettingsPageSkeleton', <SettingsPageSkeleton key="sp" sections={1} rows={1} />, 3 + 2 + 3],
    ['SettingsPageSkeleton, children', <SettingsPageSkeleton key="spc"><span /></SettingsPageSkeleton>, 3],
    ['SplitViewSkeleton', <SplitViewSkeleton key="sv" />, 3 + 9 * 5 + 3],
    ['SplitViewSkeleton, own panes', <SplitViewSkeleton key="svo" list={<span />} detail={<span />} listWidth={360} />, 0],
  ];

  it.each(pieces)('%s draws its placeholders', (_name, element, count) => {
    const { container } = render(element);
    expect(bars(container)).toBe(count);
  });

  it('draws nothing for negative counts', () => {
    const { container } = render(<TableSkeleton columns={-1} rows={-2} header={false} />);
    expect(bars(container)).toBe(0);
  });

  it('sets the split view list width', () => {
    const { container } = render(<SplitViewSkeleton listWidth={360} list={<span />} />);
    const list = container.querySelector<HTMLElement>('[style]');
    expect(list?.style.getPropertyValue('--list-width')).toBe('360px');
  });
});
