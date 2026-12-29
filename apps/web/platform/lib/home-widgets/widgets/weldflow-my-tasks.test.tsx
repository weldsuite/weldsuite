import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

interface MockRow {
  id: string;
  title: string;
  project: string;
  status: string;
  priority: string;
}

const m = vi.hoisted(() => ({ open: vi.fn(), tasks: vi.fn() }));

vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'user_me' } }) }));
vi.mock('@/hooks/queries/use-task-queries', () => ({ useTasks: m.tasks }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: m.open }),
  useObjectPanelNavigationSource: () => undefined,
}));
vi.mock('@/components/home/app-cards', () => ({
  FlowCard: ({ rows, onRowClick }: { rows: MockRow[]; onRowClick: (row: MockRow) => void }) =>
    rows.map((row) => (
      <button key={row.id} type="button" onClick={() => onRowClick(row)}>
        {[row.title, row.project, row.status, row.priority].join(' | ')}
      </button>
    )),
}));
// Radix Select needs layout APIs jsdom lacks: show every option instead.
vi.mock('@weldsuite/ui/components/select', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return { Select: Pass, SelectTrigger: Pass, SelectValue: () => null, SelectContent: Pass, SelectItem: Pass };
});

import { en } from '@weldsuite/i18n/locales/en';
import { weldflowMyTasksWidget } from './weldflow-my-tasks';

const { HomeRender, SettingsForm, defaultSettings } = weldflowMyTasksWidget;

beforeEach(() => {
  m.open.mockReset();
  m.tasks.mockReset().mockReturnValue({
    isLoading: false,
    data: {
      data: [
        { id: 't1', title: 'Write copy', status: 'in_review', priority: 'urgent', projectName: 'Website' },
        { id: 't2', status: 'doing', project: { name: 'Shop' } },
      ],
    },
  });
});

describe('my tasks on Home', () => {
  it('lists my tasks and opens one from its row', () => {
    render(<HomeRender settings={defaultSettings} />);
    expect(m.tasks).toHaveBeenCalledWith({ assigneeId: 'user_me', status: undefined, priority: undefined, pageSize: 10 });
    expect(screen.getByText('— | Shop | in_progress | low')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Write copy | Website | review | high'));
    expect(m.open).toHaveBeenCalledWith({ type: 'task', id: 't1' });
  });

  it('names the statuses and priorities to choose from in words', () => {
    if (!SettingsForm) throw new Error('the widget has no settings');
    render(<SettingsForm value={defaultSettings} onChange={vi.fn()} />);
    const { flowStatus, flowPriority } = en.weldsuiteHome.cards;
    expect(screen.getByText(flowStatus.in_progress)).toBeInTheDocument();
    expect(screen.getByText(flowPriority.high)).toBeInTheDocument();
    expect(screen.queryByText('in_progress')).toBeNull();
  });
});
