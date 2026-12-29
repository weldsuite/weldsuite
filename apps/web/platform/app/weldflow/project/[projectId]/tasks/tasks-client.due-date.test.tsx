import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ProjectPermissionContext } from '@/app/weldflow/contexts/project-permission-context';
import { deliveryFor } from './backlog/_components/backlog-test-fixtures';
import { TasksClient } from './tasks-client';

interface DialogProps {
  onSave: (data: Record<string, unknown>) => void;
  onUpdate: (id: string, data: Record<string, unknown>) => void;
}
const state = vi.hoisted(() => ({
  dialog: null as null | DialogProps,
  api: { createGlobal: vi.fn(), create: vi.fn(), update: vi.fn(), listSubtasks: vi.fn() },
}));

// A workspace in Auckland (UTC+13 in December), whatever the viewer's time zone.
vi.mock('@/contexts/task-dates-context', async () => {
  const { createTaskDates } = await import('@/lib/task-dates');
  const dates = createTaskDates('Pacific/Auckland');
  return { useTaskDates: () => dates };
});
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()), useAuth: () => ({ userId: 'user_1' }) }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ projectId: 'p1' }),
  usePathname: () => '/weldflow/project/p1/tasks',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/contexts/breadcrumb-context', () => ({ useOptionalBreadcrumbs: () => {} }));
vi.mock('@/components/objects/company/use-company-data', () => ({
  useCompanies: () => ({ data: { data: [] } }),
}));
vi.mock('@weldsuite/ui/components/calendar', () => ({
  Calendar: ({ onSelect }: { onSelect: (date: Date) => void }) => <button type="button" onClick={() => onSelect(new Date(2026, 11, 24))}>pick 24</button>,
}));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelNavigationReporter: () => () => {},
}));
vi.mock('@/hooks/queries/use-feature-flags-queries', () => ({ useFeatureFlag: () => false }));
vi.mock('@/hooks/queries/use-flow-agile-queries', () => ({
  useProjectDelivery: () => deliveryFor('scrum'),
  useUpdateTaskAgile: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceMemberDirectory: () => ({ data: { data: [] } }),
}));
vi.mock('@/app/weldflow/lib/api-client', () => ({
  tasksApi: state.api,
  membersApi: { list: vi.fn(async () => ({ success: true, data: [] })) },
  labelsApi: { list: vi.fn(async () => ({ success: true, data: [] })), create: vi.fn() },
  stagesApi: { list: vi.fn(async () => ({ success: true, data: [] })) },
}));
vi.mock('@/app/weldcrm/task-dialog', () => ({
  // The page has a second one, for subtasks.
  TaskDialog: (props: DialogProps & { allowCreateMore?: boolean }) => {
    if (props.allowCreateMore) state.dialog = props;
    return null;
  },
}));

const permissions = {
  permissions: null,
  isLoading: false,
  error: null,
  refetch: async () => {},
  canRead: true,
  canWrite: true,
  isAdmin: true,
  isViewer: false,
  role: 'admin',
};

const task = (over: object) => ({ id: 't1', title: 'Alpha', status: 'todo', priority: 'medium', createdAt: '2026-12-01T00:00:00.000Z', dueDate: '2026-12-21T11:00:00.000Z', ...over });

function show(row = task({})) {
  return render(
    <I18nProvider initialLanguage="en">
      <ProjectPermissionContext.Provider value={permissions}>
        <TasksClient projectId="p1" initialTasks={[row] as never} />
      </ProjectPermissionContext.Provider>
    </I18nProvider>,
  );
}

describe("due dates in the task list, in the workspace's time zone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.api.listSubtasks.mockResolvedValue({ success: true, data: [] });
  });

  it('shows the day of the workspace and creates a task with the picked one', async () => {
    state.api.create.mockResolvedValue({ success: true, data: task({ id: 't2', title: 'Beta', dueDate: '2026-12-27T11:00:00.000Z' }) });
    show();
    expect((await screen.findAllByText(/Dec 22/)).length).toBeGreaterThan(0);
    await act(async () => state.dialog!.onSave({ title: 'Beta', status: 'todo', dueDate: new Date(2026, 11, 28) }));
    expect(state.api.create).toHaveBeenCalledWith('p1', expect.objectContaining({ dueDate: '2026-12-27T11:00:00.000Z' }));
    expect((await screen.findAllByText(/Dec 28/)).length).toBeGreaterThan(0);
  });

  it('saves a changed day, and null for a cleared one', async () => {
    state.api.update.mockResolvedValue({ success: true });
    show();
    await act(async () => state.dialog!.onUpdate('t1', { dueDate: new Date(2026, 11, 29) }));
    expect(state.api.update).toHaveBeenLastCalledWith('p1', 't1', { dueDate: '2026-12-28T11:00:00.000Z' });
    await act(async () => state.dialog!.onUpdate('t1', { dueDate: null }));
    expect(state.api.update).toHaveBeenLastCalledWith('p1', 't1', { dueDate: null });
  });

  it('saves a changed duration, and null for a cleared one', async () => {
    state.api.update.mockResolvedValue({ success: true });
    show(task({ duration: 30 }));
    const menus = screen.getAllByRole('button').filter((button) => button.getAttribute('aria-haspopup') === 'menu');
    await userEvent.click(menus.at(-1)!);
    await userEvent.click(await screen.findByRole('menuitem', { name: /^edit/i }));
    await act(async () => state.dialog!.onUpdate('t1', { title: 'Alpha', duration: 45 }));
    await waitFor(() => expect(state.api.update).toHaveBeenLastCalledWith('p1', 't1', { title: 'Alpha', duration: 45 }));
    await userEvent.click(screen.getAllByRole('button').filter((button) => button.getAttribute('aria-haspopup') === 'menu').at(-1)!);
    await userEvent.click(await screen.findByRole('menuitem', { name: /^edit/i }));
    await act(async () => state.dialog!.onUpdate('t1', { title: 'Alpha', duration: null }));
    await waitFor(() => expect(state.api.update).toHaveBeenLastCalledWith('p1', 't1', { title: 'Alpha', duration: null }));
  });

  it('keeps the day of a duplicated task', async () => {
    state.api.create.mockResolvedValue({ success: true, data: task({ id: 't3', title: 'Alpha copy' }) });
    show();
    const menus = screen.getAllByRole('button').filter((button) => button.getAttribute('aria-haspopup') === 'menu');
    await userEvent.click(menus.at(-1)!);
    await userEvent.click(await screen.findByRole('menuitem', { name: /duplicate/i }));
    await waitFor(() => expect(state.api.create).toHaveBeenCalledWith('p1', expect.objectContaining({ dueDate: '2026-12-21T11:00:00.000Z' })));
  });

  it('groups by the day of the workspace', async () => {
    // It is already 22 December in Auckland.
    vi.useFakeTimers({ now: new Date('2026-12-21T12:00:00.000Z'), toFake: ['Date'] });
    try {
      show();
      await userEvent.click(screen.getAllByRole('button', { name: 'Status' })[0]!);
      await userEvent.click(await screen.findByRole('button', { name: 'Due Date' }));
      expect((await screen.findAllByText('Today')).length).toBeGreaterThan(0);
      expect(screen.queryByText('Overdue')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('saves a day picked in the row, and null when it is cleared there', async () => {
    state.api.update.mockResolvedValue({ success: true });
    show();
    const dates = await screen.findAllByRole('button', { name: /Dec 22/ });
    await userEvent.click(dates.find((button) => button.getAttribute('aria-haspopup') === 'dialog')!);
    await userEvent.click(await screen.findByText('pick 24'));
    await waitFor(() => expect(state.api.update).toHaveBeenLastCalledWith('p1', 't1', { dueDate: '2026-12-23T11:00:00.000Z' }));
    await userEvent.click(await screen.findByRole('button', { name: /^clear/i }));
    await waitFor(() => expect(state.api.update).toHaveBeenLastCalledWith('p1', 't1', { dueDate: null }));
  });
});
