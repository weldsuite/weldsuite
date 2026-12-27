import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({ getTasks: vi.fn() }));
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
    GanttMarker: None,
    GanttToday: None,
    GanttFeatureItem: None,
    GanttTreeView: ({ features }: { features: { id: string; name: string; endAt: Date }[] }) => (
      <>{features.map((f) => <p key={f.id}>{`${f.name} ends ${f.endAt.toISOString()}`}</p>)}</>
    ),
  };
});
vi.mock('@/components/objects/task/use-task-data', () => ({
  TASK_DELETED_EVENT: 'weld:task-deleted',
  TASKS_CHANGED_EVENT: 'weld:tasks-changed',
}));
vi.mock('@/app/weldflow/lib/api-client', () => ({
  ganttApi: { getTasks: state.getTasks, getMilestones: vi.fn(async () => ({ success: true, data: [] })) },
  tasksApi: {},
  membersApi: { list: vi.fn(async () => ({ success: true, data: [] })) },
  labelsApi: {},
}));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ canWrite: true, isAdmin: true }) }));
vi.mock('@/app/weldflow/hooks/use-project-labels', () => ({ useProjectLabels: () => [[], vi.fn()] }));
vi.mock('@/app/weldcrm/task-dialog', () => ({ TaskDialog: () => null }));
vi.mock('@/components/entity-list', () => ({ FilterPills: () => null }));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelNavigationSource: () => undefined,
}));
vi.mock('@/hooks/use-workspace-url', () => ({ useWorkspaceUrl: () => (path: string) => path }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('./_baseline/baseline-overlay', () => ({ BaselineOverlay: () => null }));

import Page from './page';

const task = (dueDate: string) => ({ id: 't1', title: 'Alpha', status: 'todo', startDate: '2026-12-10T00:00:00.000Z', dueDate });

describe('Gantt', () => {
  it('moves the bar right away when the task panel changes the due date', async () => {
    state.getTasks.mockResolvedValue({ success: true, data: [task('2026-12-20T00:00:00.000Z')] });
    render(<I18nProvider initialLanguage="en"><Page /></I18nProvider>);
    expect(await screen.findByText('Alpha ends 2026-12-20T00:00:00.000Z')).toBeInTheDocument();

    state.getTasks.mockResolvedValue({ success: true, data: [task('2026-12-28T00:00:00.000Z')] });
    act(() => void window.dispatchEvent(new CustomEvent('weld:tasks-changed')));
    expect(await screen.findByText('Alpha ends 2026-12-28T00:00:00.000Z')).toBeInTheDocument();
  });
});
