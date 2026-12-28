import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const open = vi.hoisted(() => vi.fn());

interface MockRow {
  id: string;
  name: string;
  due: string;
}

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
  useObjectPanel: () => ({ open }),
  useObjectPanelNavigationSource: () => undefined,
}));
vi.mock('@/components/home/app-cards', () => ({
  ProjectsCard: ({ rows, onRowClick }: { rows: MockRow[]; onRowClick: (row: MockRow) => void }) =>
    rows.map((row) => (
      <button key={row.name} type="button" onClick={() => onRowClick(row)}>{`${row.name}: ${row.due}`}</button>
    )),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
// Radix Select needs layout APIs jsdom lacks: show every option instead.
vi.mock('@weldsuite/ui/components/select', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return { Select: Pass, SelectTrigger: Pass, SelectValue: () => null, SelectContent: Pass, SelectItem: Pass };
});

import { en } from '@weldsuite/i18n/locales/en';
import { weldflowProjectsWidget } from './weldflow-projects';

describe('projects on Home', () => {
  it("shows the due day in the workspace's time zone, or a dash without one", () => {
    const { HomeRender } = weldflowProjectsWidget;
    render(<HomeRender settings={{ status: 'all', maxCount: 10 }} />);
    expect(screen.getByText('Website: Dec 22')).toBeInTheDocument();
    expect(screen.getByText('Shop: —')).toBeInTheDocument();
  });

  it('opens a project from its row', () => {
    const { HomeRender } = weldflowProjectsWidget;
    render(<HomeRender settings={{ status: 'on-hold', maxCount: 10 }} />);
    expect(screen.queryByText(/Website/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Shop: —' }));
    expect(open).toHaveBeenCalledWith({ type: 'project', id: 'p2' });
  });

  it('names the statuses to choose from in words', () => {
    const { SettingsForm, defaultSettings } = weldflowProjectsWidget;
    if (!SettingsForm) throw new Error('the widget has no settings');
    render(<SettingsForm value={defaultSettings} onChange={vi.fn()} />);
    expect(screen.getByText(en.weldsuiteHome.cards.projectStatus['on-track'])).toBeInTheDocument();
    expect(screen.queryByText('on-track')).toBeNull();
  });
});
