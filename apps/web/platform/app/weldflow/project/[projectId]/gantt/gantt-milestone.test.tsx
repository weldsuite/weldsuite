import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { I18nProvider } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({ getMilestones: vi.fn(), updateMilestone: vi.fn() }));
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
    GanttMarker: ({ id, label, onSelect }: { id: string; label: string; onSelect: (id: string, event: unknown) => void }) => (
      <button type="button" onClick={(event) => onSelect(id, event)}>{label}</button>
    ),
    GanttToday: None,
    GanttFeatureItem: None,
    GanttTreeView: None,
  };
});
vi.mock('@/components/objects/task/use-task-data', () => ({
  TASK_DELETED_EVENT: 'weld:task-deleted',
  TASKS_CHANGED_EVENT: 'weld:tasks-changed',
}));
vi.mock('@/app/weldflow/lib/api-client', () => ({
  ganttApi: {
    getTasks: vi.fn(async () => ({ success: true, data: [] })),
    getMilestones: state.getMilestones,
    updateMilestone: state.updateMilestone,
  },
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

const copy = en.projects.gantt;
const milestone = (status: string) => ({ success: true, data: [{ id: 'ms_1', name: 'Design approved', dueDate: '2026-12-20T00:00:00.000Z', status }] });

describe('a milestone in the Gantt', () => {
  it('is marked as completed from its menu, and reopened', async () => {
    const user = userEvent.setup();
    state.updateMilestone.mockResolvedValue({ success: true, data: { id: 'ms_1' } });
    state.getMilestones.mockResolvedValueOnce(milestone('pending')).mockResolvedValue(milestone('completed'));
    render(<I18nProvider initialLanguage="en"><Page /></I18nProvider>);

    await user.click(await screen.findByRole('button', { name: 'Design approved' }));
    await user.click(await screen.findByRole('menuitem', { name: copy.completeMilestone }));
    expect(state.updateMilestone).toHaveBeenLastCalledWith('p1', 'ms_1', { status: 'completed' });
    await waitFor(() => expect(state.getMilestones).toHaveBeenCalledTimes(2));

    await user.click(await screen.findByRole('button', { name: 'Design approved' }));
    await user.click(await screen.findByRole('menuitem', { name: copy.reopenMilestone }));
    expect(state.updateMilestone).toHaveBeenLastCalledWith('p1', 'ms_1', { status: 'pending' });
  });
});
