import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

// A workspace in Auckland (UTC+13 in December), whatever the viewer's time zone.
vi.mock('@/contexts/task-dates-context', async () => {
  const { createTaskDates } = await import('@/lib/task-dates');
  const dates = createTaskDates('Pacific/Auckland');
  return { useTaskDates: () => dates };
});
vi.mock('@/hooks/queries/use-task-queries', () => ({
  useTaskProjects: () => ({
    isLoading: false,
    data: {
      data: [
        { id: 'p1', name: 'Website', status: 'active', endDate: '2026-12-21T11:00:00.000Z' },
        { id: 'p2', name: 'Shop', status: 'on_hold' },
      ],
    },
  }),
}));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelNavigationSource: () => undefined,
}));
vi.mock('@/components/home/app-cards', () => ({
  ProjectsCard: ({ rows }: { rows: { name: string; due: string }[] }) => rows.map((row) => <p key={row.name}>{`${row.name}: ${row.due}`}</p>),
}));

import { weldflowProjectsWidget } from './weldflow-projects';

describe('projects on Home', () => {
  it("shows the due day in the workspace's time zone, or a dash without one", () => {
    const { HomeRender } = weldflowProjectsWidget;
    render(<HomeRender settings={{ status: 'all', maxCount: 10 }} />);
    expect(screen.getByText('Website: Dec 22')).toBeInTheDocument();
    expect(screen.getByText('Shop: —')).toBeInTheDocument();
  });
});
