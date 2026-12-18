import { describe, expect, it } from 'vitest';
import type { TaskRow } from '@weldsuite/app-api-client/domains/tasks';
import { toCrmTask } from './task-panel';

const row = (priority: string | null) =>
  ({ id: 'tsk_1', title: 'Box hinge prototype 2', status: 'todo', priority, createdAt: '2026-12-01T09:00:00.000Z' }) as unknown as TaskRow;

describe('the task panel’s priority', () => {
  // The panel folded "urgent" and "critical" into "high", so an urgent task
  // read High in the panel and Urgent in the list beside it.
  it('keeps an urgent or critical task as it is stored', () => {
    expect(toCrmTask(row('urgent'), new Map()).priority).toBe('urgent');
    expect(toCrmTask(row('critical'), new Map()).priority).toBe('critical');
  });

  it('keeps the other priorities, and shows none for an unknown one', () => {
    expect(toCrmTask(row('high'), new Map()).priority).toBe('high');
    expect(toCrmTask(row('low'), new Map()).priority).toBe('low');
    expect(toCrmTask(row(null), new Map()).priority).toBeUndefined();
    expect(toCrmTask(row('none'), new Map()).priority).toBeUndefined();
  });
});
