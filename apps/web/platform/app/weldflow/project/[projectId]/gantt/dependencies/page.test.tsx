import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { GanttChart as RealGanttChart } from './_components/gantt-chart';

type ChartProps = Parameters<typeof RealGanttChart>[0];
const state = vi.hoisted(() => ({ schedule: {} as Record<string, unknown>, chart: null as unknown }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'prj_1' }) }));
vi.mock('@/hooks/queries/use-project-schedule-queries', () => ({
  useProjectSchedule: () => ({ data: state.schedule, isLoading: false, isError: false }),
  useUpdateScheduleSettings: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateTaskDependency: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ canWrite: true, isAdmin: true }) }));
vi.mock('./_components/gantt-chart', () => ({
  GanttChart: (props: ChartProps) => {
    state.chart = props;
    return null;
  },
}));
vi.mock('./_components/task-panel', () => ({ TaskPanel: () => null }));

import DependenciesPage from './page';

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.scrollIntoView ??= () => undefined;
});

const task = (id: string, critical: boolean) => ({ id, number: 1, title: id, status: 'todo', critical, scheduled: true, linked: true, deliverableId: null, plannedStart: '2026-12-01', plannedFinish: '2026-12-02' });

beforeEach(() => {
  state.schedule = {
    settings: { workingDays: [1, 2, 3, 4, 5], holidays: [], autoSchedule: false },
    goLive: { date: null, source: null, baselineVersion: null },
    finish: '2026-12-02',
    goLiveSlackDays: null,
    tasks: [task('t1', true), task('t2', false)],
    dependencies: [],
    conflicts: [],
    criticalPath: ['t1'],
    deliverables: [{ id: 'dl_1', code: 'D1', title: 'Homepage' }],
    summary: { taskCount: 2, scheduledCount: 2, unlinkedCount: 0, linkCount: 0, criticalCount: 1, criticalSpanDays: 2, conflictCount: 0 },
  };
  render(<I18nProvider initialLanguage="en"><DependenciesPage /></I18nProvider>);
});

const chart = () => state.chart as ChartProps;

describe('DependenciesPage, the toolbar', () => {
  it('zooms, and hides the critical path', () => {
    fireEvent.click(screen.getByRole('radio', { name: 'Quarter' }));
    expect(chart().zoom).toBe('quarter');
    expect(chart().showCritical).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show critical path' }));
    expect(chart().showCritical).toBe(false);
  });

  it('shows the critical tasks only when asked', async () => {
    expect(chart().rows).toHaveLength(2);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(await screen.findByRole('option', { name: /D1/ })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('option', { name: /critical/i }), { key: 'Enter' });
    expect(chart().rows).toHaveLength(1);
  });
});
