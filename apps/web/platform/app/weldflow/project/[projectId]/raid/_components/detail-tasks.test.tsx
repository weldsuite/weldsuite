import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

// A workspace in Auckland (UTC+13 in December), whatever the viewer's time zone.
vi.mock('@/contexts/task-dates-context', async () => {
  const { createTaskDates } = await import('@/lib/task-dates');
  const dates = createTaskDates('Pacific/Auckland');
  return { useTaskDates: () => dates };
});
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }) }));
vi.mock('@/hooks/queries/use-project-control-queries', () => ({
  useDeleteControlLink: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetRaidTaskDone: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('./raid-parts', () => ({ OwnerCell: () => null }));
vi.mock('./raid-context', () => ({
  useRaid: () => ({ projectId: 'p1', abilities: {}, now: new Date(2026, 11, 1) }),
}));

import { DetailTasks } from './detail-tasks';

const link = (id: string, status: string, dueDate: string | null) => ({ id, target: { id, title: id, status, dueDate, ownerId: null } });

describe('tasks behind a risk', () => {
  it("shows the due day in the workspace's time zone", () => {
    render(
      <I18nProvider initialLanguage="en">
        <DetailTasks
          item={{ kind: 'risk', taskProgress: { done: 1, total: 3 } } as never}
          tasks={[link('Dated', 'todo', '2026-12-21T11:00:00.000Z'), link('Undated', 'todo', null), link('Finished', 'done', '2026-12-21T11:00:00.000Z')] as never}
          onCreateTask={vi.fn()}
          onLinkTask={vi.fn()}
        />
      </I18nProvider>,
    );
    const rows = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(rows[0]).toMatch(/22/);
    expect(rows[1]).not.toMatch(/\d/);
    expect(rows[2]).not.toMatch(/22/);
  });
});
