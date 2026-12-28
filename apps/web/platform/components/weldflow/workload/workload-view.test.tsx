import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';

const api = vi.hoisted(() => ({ getMilestones: vi.fn(), createMilestone: vi.fn(), updateMilestone: vi.fn() }));
// A workspace in Auckland (UTC+13 in December), whatever the viewer's time zone.
vi.mock('@/contexts/task-dates-context', async () => {
  const { createTaskDates } = await import('@/lib/task-dates');
  const dates = createTaskDates('Pacific/Auckland');
  return { useTaskDates: () => dates };
});
vi.mock('@/app/weldflow/lib/api-client', () => ({ ganttApi: api }));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ canWrite: true }) }));
vi.mock('@/components/entity-list', () => ({ FilterPills: () => null }));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelNavigationSource: () => undefined,
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('@weldsuite/ui/components/gantt', async (importOriginal) => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const None = () => null;
  return {
    ...(await importOriginal<object>()),
    GanttProvider: Pass,
    GanttTimeline: Pass,
    GanttSidebar: None,
    GanttHeader: None,
    GanttToday: None,
    GanttFeatureItem: None,
    GanttMarker: ({ id, label, date, onSelect }: { id: string; label: string; date: Date; onSelect: (id: string) => void }) => (
      <button type="button" onClick={() => onSelect(id)}>{`${label} on ${date.getDate()}`}</button>
    ),
    GanttCreateMarkerTrigger: ({ onCreateMarker }: { onCreateMarker: (date: Date) => void }) => (
      <button type="button" onClick={() => onCreateMarker(new Date(2026, 11, 24))}>add marker</button>
    ),
  };
});
vi.mock('@weldsuite/ui/components/calendar', () => ({
  Calendar: ({ onSelect }: { onSelect: (date: Date) => void }) => <button type="button" onClick={() => onSelect(new Date(2026, 11, 28))}>pick 28</button>,
}));

import { WorkloadView } from './workload-view';

const milestone = (id: string, name: string, dueDate: string | null) => ({ id, name, status: 'planned', dueDate });
const dated = { id: 't1', title: 'Alpha', estimatedHours: 8, startDate: '2026-12-20T11:00:00.000Z', dueDate: '2026-12-21T11:00:00.000Z' };

function show() {
  return render(
    <I18nProvider initialLanguage="en">
      <WorkloadView
        projectId="p1"
        error={null}
        initialData={{ teamMembers: [{ userId: 'u1', name: 'Ann', role: 'owner', capacity: 40, tasks: [dated] }, { userId: 'u2', name: 'Bo', role: 'reviewer', capacity: 40, tasks: [] }], unassigned: { tasks: [{ ...dated, id: 't2' }] } } as never}
      />
    </I18nProvider>,
  );
}

describe("milestones on the workload, in the workspace's time zone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getMilestones.mockResolvedValue({ success: true, data: [milestone('m1', 'Launch', '2026-12-21T11:00:00.000Z')] });
    api.updateMilestone.mockResolvedValue({ success: true });
  });

  it('shows and creates one on the day of the workspace', async () => {
    api.createMilestone.mockResolvedValue({ success: true, data: milestone('m2', 'Demo', '2026-12-23T11:00:00.000Z') });
    show();
    expect(await screen.findByText('Launch on 22')).toBeInTheDocument();
    await userEvent.click(screen.getByText('add marker'));
    expect(api.createMilestone).toHaveBeenCalledWith('p1', expect.objectContaining({ dueDate: '2026-12-23T11:00:00.000Z' }));
    expect(await screen.findByText('Demo on 24')).toBeInTheDocument();
  });

  it('moves one to the picked day', async () => {
    show();
    await userEvent.click(await screen.findByText('Launch on 22'));
    await userEvent.click(await screen.findByText('Change date'));
    await userEvent.click(await screen.findByText('pick 28'));
    expect(api.updateMilestone).toHaveBeenCalledWith('p1', 'm1', { dueDate: '2026-12-27T11:00:00.000Z' });
  });
});
