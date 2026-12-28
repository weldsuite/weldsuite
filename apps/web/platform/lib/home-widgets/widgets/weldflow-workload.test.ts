import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createTaskDates } from '@/lib/task-dates';
import { workloadRows } from './weldflow-workload';

vi.mock('@/components/home/app-cards', () => ({ WorkloadCard: () => null }));

// A Wednesday.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 16, 10));
});
afterEach(() => {
  vi.useRealTimers();
});

const overview = {
  startDate: new Date(),
  endDate: new Date(),
  totalCapacity: 0,
  totalAllocated: 0,
  utilization: 0,
  overallocatedCount: 0,
  teamMembers: [
    {
      userId: 'user_1',
      name: 'Ann',
      role: 'Designer',
      capacity: 20,
      tasks: [
        { id: 't1', title: 'Logo', startDate: '2026-12-16T00:00:00.000Z', dueDate: '2026-12-17T00:00:00.000Z', estimatedHours: 4 },
        { id: 't2', title: 'Someday' },
      ],
    },
    { userId: 'user_2', name: 'Bob' },
  ],
};

describe('workloadRows', () => {
  it('shows the real members with their hours, capacity and open tasks', () => {
    const [ann, bob] = workloadRows(overview, createTaskDates());
    expect(ann).toMatchObject({ name: 'Ann', role: 'Designer', hours: 2, hoursPerDay: 4, tasks: 2 });
    expect(ann!.chart).toHaveLength(14);
    expect(ann!.chart.slice(0, 3)).toEqual([50, 50, 0]);
    expect(bob).toMatchObject({ name: 'Bob', hours: 0, hoursPerDay: 8, tasks: 0 });
  });

  it('has nobody to show without a workload', () => {
    expect(workloadRows(undefined, createTaskDates())).toEqual([]);
  });
});
