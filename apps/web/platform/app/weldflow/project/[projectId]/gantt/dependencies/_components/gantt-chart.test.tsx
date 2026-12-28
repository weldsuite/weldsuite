import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ProjectSchedule, ScheduleTask } from '@weldsuite/app-api-client/domains/project-schedule';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

import { GanttChart } from './gantt-chart';
import { PX_PER_DAY } from '../_lib/gantt';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const task = (id: string, start: number, finish: number): ScheduleTask => ({
  id, number: 1, title: id, status: 'todo', priority: 'medium', assigneeId: null, parentTaskId: null, deliverableId: null, progress: '0',
  startDate: null, dueDate: null, scheduled: true, done: false, plannedStart: day(start), plannedFinish: day(finish), durationDays: 1,
  earlyStart: day(start), earlyFinish: day(finish), lateStart: day(start), lateFinish: day(finish), totalFloat: 0, critical: false, shiftDays: 0, linked: false,
});

const tasks = [task('Order wheels', -90, -80), task('Mount wheels', 5, 40)];
const schedule = {
  projectId: 'p1', tasks, dependencies: [], conflicts: [], criticalPath: [], settings: { workingDays: [1, 2, 3, 4, 5], holidays: [] },
  goLive: { date: null, source: null, baselineVersion: null },
} as unknown as ProjectSchedule;

const chart = (zoom: 'week' | 'month') => (
  <GanttChart schedule={schedule} rows={tasks} zoom={zoom} showCritical={false} selectedId={null} onSelect={vi.fn()} />
);

describe('GanttChart (TASK-1077)', () => {
  const scrolled = (container: HTMLElement) => Math.max(...[...container.querySelectorAll('*')].map((el) => el.scrollLeft));

  afterEach(() => vi.restoreAllMocks());

  it('opens near today instead of at the first task, and again after a zoom', () => {
    const { container, rerender } = render(chart('week'));
    expect(screen.getByText('Order wheels')).toBeInTheDocument();
    // The first task lies 90 days back.
    expect(scrolled(container)).toBeGreaterThanOrEqual(90 * PX_PER_DAY.week);
    const week = scrolled(container);
    rerender(chart('month'));
    expect(scrolled(container)).toBeLessThan(week);
    expect(scrolled(container)).toBeGreaterThanOrEqual(90 * PX_PER_DAY.month);
  });
});
