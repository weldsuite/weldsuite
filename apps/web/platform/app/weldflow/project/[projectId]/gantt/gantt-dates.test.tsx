import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

interface DialogProps {
  onSave: (data: Record<string, unknown>) => Promise<void>;
  onUpdate: (id: string, data: Record<string, unknown>) => void;
}
const state = vi.hoisted(() => ({
  move: null as null | ((id: string, start: Date, end: Date) => Promise<void>),
  dialog: null as null | DialogProps,
  tasks: { create: vi.fn(), update: vi.fn() },
  gantt: { getTasks: vi.fn(), getMilestones: vi.fn(), updateTaskDates: vi.fn(), createMilestone: vi.fn() },
}));
// A workspace in Auckland (UTC+13 in December), whatever the viewer's time zone.
vi.mock('@/contexts/task-dates-context', async () => {
  const { createTaskDates } = await import('@/lib/task-dates');
  const dates = createTaskDates('Pacific/Auckland');
  return { useTaskDates: () => dates };
});
vi.mock('@weldsuite/ui/components/gantt', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const None = () => null;
  return {
    GanttProvider: Pass,
    GanttTimeline: Pass,
    GanttFeatureList: Pass,
    GanttSidebar: None,
    GanttSidebarItem: None,
    GanttHeader: None,
    GanttMarker: ({ label, date }: { label: string; date: Date }) => <p>{`${label} on ${date.getDate()}`}</p>,
    GanttToday: None,
    GanttFeatureItem: ({ onMove }: { onMove: typeof state.move }) => {
      state.move = onMove;
      return null;
    },
    GanttTreeView: ({ features, renderFeature }: { features: { id: string; name: string; endAt: Date }[]; renderFeature: (feature: unknown) => ReactNode }) => (
      <>{features.map((f) => <div key={f.id}><p>{`${f.name} ends ${f.endAt.getDate()}`}</p>{renderFeature(f)}</div>)}</>
    ),
  };
});
vi.mock('@/components/objects/task/use-task-data', () => ({
  TASK_DELETED_EVENT: 'weld:task-deleted',
  TASKS_CHANGED_EVENT: 'weld:tasks-changed',
}));
vi.mock('@/app/weldflow/lib/api-client', () => ({
  ganttApi: state.gantt,
  tasksApi: state.tasks,
  membersApi: { list: vi.fn(async () => ({ success: true, data: [] })) },
  labelsApi: {},
}));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ canWrite: true, isAdmin: true }) }));
vi.mock('@/app/weldflow/hooks/use-project-labels', () => ({ useProjectLabels: () => [[], vi.fn()] }));
vi.mock('@/app/weldcrm/task-dialog', () => ({ TaskDialog: (props: DialogProps) => {
    state.dialog = props;
    return null;
  } }));
vi.mock('@/components/entity-list', () => ({ FilterPills: () => null }));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelNavigationSource: () => undefined,
}));
vi.mock('@/hooks/use-workspace-url', () => ({ useWorkspaceUrl: () => (path: string) => path }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('./_baseline/baseline-overlay', () => ({ BaselineOverlay: () => null }));

import Page from './page';

const task = (id: string, over: object) => ({ id, title: id, status: 'todo', ...over });

describe("Gantt dates in the workspace's time zone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.gantt.getTasks.mockResolvedValue({
      success: true,
      data: [
        task('Alpha', { dueDate: '2026-12-21T11:00:00.000Z' }),
        task('Child', { parentTaskId: 'Alpha', startDate: '2026-12-18T11:00:00.000Z', dueDate: '2026-12-22T11:00:00.000Z' }),
        task('Undated', {}),
      ],
    });
    state.gantt.getMilestones.mockResolvedValue({ success: true, data: [{ id: 'm1', name: 'Launch', dueDate: '2026-12-23T11:00:00.000Z' }] });
  });

  async function show() {
    render(<I18nProvider initialLanguage="en"><Page /></I18nProvider>);
    await screen.findByText('Alpha ends 22');
  }

  it('shows tasks, subtasks and milestones on the day of the workspace', async () => {
    await show();
    expect(screen.getByText('Child ends 23')).toBeInTheDocument();
    expect(screen.getByText('Launch on 24')).toBeInTheDocument();
  });

  it('saves a dragged bar on the day it was dropped', async () => {
    state.gantt.updateTaskDates.mockResolvedValue({ success: true });
    await show();
    await act(() => state.move!('Alpha', new Date(2026, 11, 20), new Date(2026, 11, 26)));
    expect(state.gantt.updateTaskDates).toHaveBeenCalledWith('p1', 'Alpha', '2026-12-19T11:00:00.000Z', '2026-12-25T11:00:00.000Z');
  });

  it('creates and edits a task with the picked day, and clears it with null', async () => {
    state.tasks.create.mockResolvedValue({ success: true, data: task('New', { dueDate: '2026-12-27T11:00:00.000Z' }) });
    state.tasks.update.mockResolvedValue({ success: true });
    await show();
    await act(() => state.dialog!.onSave({ title: 'New', status: 'todo', dueDate: new Date(2026, 11, 28) }));
    expect(state.tasks.create).toHaveBeenCalledWith('p1', expect.objectContaining({ dueDate: '2026-12-27T11:00:00.000Z' }));
    expect(await screen.findByText('New ends 28')).toBeInTheDocument();

    act(() => state.dialog!.onUpdate('Alpha', { dueDate: new Date(2026, 11, 29) }));
    act(() => state.dialog!.onUpdate('Alpha', { dueDate: null }));
    await waitFor(() => expect(state.tasks.update.mock.calls.map((call) => call[2])).toEqual([{ dueDate: '2026-12-28T11:00:00.000Z' }, { dueDate: null }]));
  });
});
