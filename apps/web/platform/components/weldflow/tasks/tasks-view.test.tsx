import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

// A workspace in Auckland (UTC+13 in December), whatever the viewer's time zone.
vi.mock('@/contexts/task-dates-context', async () => {
  const { createTaskDates } = await import('@/lib/task-dates');
  const dates = createTaskDates('Pacific/Auckland');
  return { useTaskDates: () => dates };
});
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/app/weldflow/lib/api-client', () => ({ labelsApi: { list: vi.fn(async () => ({ success: true, data: [] })) } }));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelNavigationSource: () => undefined,
}));

import { TasksView } from './tasks-view';

const task = (id: string, title: string, dueDate: string) => ({ id, title, status: 'todo', createdAt: '2026-12-01T00:00:00.000Z', dueDate });

describe('TasksView', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-12-21T12:00:00.000Z'), toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());

  it("takes today and tomorrow from the workspace's calendar", async () => {
    // It is already 22 December in Auckland.
    render(
      <I18nProvider initialLanguage="en">
        <TasksView initialTasks={[task('a', 'Alpha', '2026-12-21T11:00:00.000Z'), task('b', 'Beta', '2026-12-22T11:00:00.000Z'), task('c', 'Gamma', '2026-12-20T11:00:00.000Z')] as never} />
      </I18nProvider>,
    );
    expect(await screen.findAllByText('Alpha')).toHaveLength(1);
    expect(screen.getAllByText('Today').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Tomorrow').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Dec 21/).length).toBeGreaterThan(0);
  });

  it('lists an overdue task of an earlier week only under Overdue', async () => {
    render(
      <I18nProvider initialLanguage="en">
        <TasksView initialTasks={[task('a', 'Long overdue', '2026-12-01T11:00:00.000Z'), task('b', 'Next month', '2027-01-20T11:00:00.000Z')] as never} />
      </I18nProvider>,
    );
    expect(await screen.findAllByText('Long overdue')).toHaveLength(1);
    expect(screen.getAllByText('Next month')).toHaveLength(1);
  });
});
