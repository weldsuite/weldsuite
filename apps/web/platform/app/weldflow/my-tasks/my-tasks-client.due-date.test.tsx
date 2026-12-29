import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

interface DialogProps {
  open: boolean;
  onSave: (data: Record<string, unknown>) => void;
  onUpdate: (id: string, data: Record<string, unknown>) => void;
}
const state = vi.hoisted(() => ({
  dialog: null as null | DialogProps,
  api: { createGlobal: vi.fn(), update: vi.fn(), updateById: vi.fn() },
}));
// A workspace in Auckland (UTC+13 in December), whatever the viewer's time zone.
vi.mock('@/contexts/task-dates-context', async () => {
  const { createTaskDates } = await import('@/lib/task-dates');
  const dates = createTaskDates('Pacific/Auckland');
  return { useTaskDates: () => dates };
});
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal<object>()), useAuth: () => ({ userId: 'user_1' }) }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceMemberDirectory: () => ({ data: { data: [] } }) }));
vi.mock('@weldsuite/ui/components/calendar', () => ({
  Calendar: ({ onSelect }: { onSelect: (date: Date) => void }) => <button type="button" onClick={() => onSelect(new Date(2026, 11, 24))}>pick 24</button>,
}));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelNavigationReporter: () => () => undefined,
}));
vi.mock('../lib/api-client', () => ({ tasksApi: state.api, projectsApi: {}, labelsApi: { list: vi.fn(async () => ({ success: true, data: [] })) } }));
vi.mock('./my-tasks-pipeline', () => ({ MyTasksPipeline: () => null }));
vi.mock('@/app/weldcrm/task-dialog', () => ({
  // The page has a second one, for subtasks.
  TaskDialog: (props: DialogProps & { allowCreateMore?: boolean }) => {
    if (props.allowCreateMore) state.dialog = props;
    return null;
  },
}));

import { MyTasksClient } from './my-tasks-client';

const task = (over: object) => ({ id: 't1', title: 'Alpha', status: 'todo', priority: 'medium', projectId: 'p1', createdAt: '2026-12-01T00:00:00.000Z', dueDate: '2026-12-21T11:00:00.000Z', ...over });

function show(tasks: unknown[] = [task({})]) {
  const ui = (rows: unknown[]) => (
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <MyTasksClient initialTasks={rows as never} projects={[{ id: 'p1', name: 'Website' }] as never} />
      </I18nProvider>
    </QueryClientProvider>
  );
  const client = new QueryClient();
  const view = render(ui(tasks));
  return { rerender: (rows: unknown[]) => view.rerender(ui(rows)) };
}

describe("due dates in My Tasks, in the workspace's time zone", () => {
  beforeEach(() => void vi.clearAllMocks());

  it('shows the day of the workspace, also after new data', async () => {
    const { rerender } = show();
    expect((await screen.findAllByText(/Dec 22/)).length).toBeGreaterThan(0);
    rerender([task({ dueDate: '2026-12-24T11:00:00.000Z' })]);
    expect((await screen.findAllByText(/Dec 25/)).length).toBeGreaterThan(0);
  });

  it('creates a task with the picked day', async () => {
    state.api.createGlobal.mockResolvedValue({ success: true, data: task({ id: 't2', title: 'Beta', dueDate: '2026-12-27T11:00:00.000Z' }) });
    show();
    act(() => state.dialog!.onSave({ title: 'Beta', status: 'todo', linkedCompanyId: 'p1', dueDate: new Date(2026, 11, 28) }));
    await waitFor(() => expect(state.api.createGlobal).toHaveBeenCalledWith(expect.objectContaining({ dueDate: '2026-12-27T11:00:00.000Z' })));
    expect((await screen.findAllByText(/Dec 28/)).length).toBeGreaterThan(0);
  });

  it('saves a changed day, and null for a cleared one', async () => {
    state.api.updateById.mockResolvedValue({ success: true });
    show();
    act(() => state.dialog!.onUpdate('t1', { dueDate: new Date(2026, 11, 29) }));
    await waitFor(() => expect(state.api.updateById).toHaveBeenCalledWith('t1', { dueDate: '2026-12-28T11:00:00.000Z' }));
    act(() => state.dialog!.onUpdate('t1', { dueDate: null }));
    await waitFor(() => expect(state.api.updateById).toHaveBeenLastCalledWith('t1', { dueDate: null }));
  });

  it('saves a changed duration, and null for a cleared one', async () => {
    state.api.updateById.mockResolvedValue({ success: true });
    show([task({ duration: 30 })]);
    const menus = screen.getAllByRole('button').filter((button) => button.getAttribute('aria-haspopup') === 'menu');
    await userEvent.click(menus.at(-1)!);
    await userEvent.click(await screen.findByRole('menuitem', { name: /^edit/i }));
    await act(async () => state.dialog!.onUpdate('t1', { title: 'Alpha', duration: 45 }));
    await waitFor(() => expect(state.api.updateById).toHaveBeenLastCalledWith('t1', { title: 'Alpha', duration: 45 }));
    await userEvent.click(screen.getAllByRole('button').filter((button) => button.getAttribute('aria-haspopup') === 'menu').at(-1)!);
    await userEvent.click(await screen.findByRole('menuitem', { name: /^edit/i }));
    await act(async () => state.dialog!.onUpdate('t1', { title: 'Alpha', duration: null }));
    await waitFor(() => expect(state.api.updateById).toHaveBeenLastCalledWith('t1', { title: 'Alpha', duration: null }));
  });

  it('keeps the day of a duplicated task', async () => {
    state.api.createGlobal.mockResolvedValue({ success: true, data: task({ id: 't3', title: 'Alpha copy' }) });
    show();
    const menus = screen.getAllByRole('button').filter((button) => button.getAttribute('aria-haspopup') === 'menu');
    await userEvent.click(menus.at(-1)!);
    await userEvent.click(await screen.findByRole('menuitem', { name: /duplicate/i }));
    await waitFor(() => expect(state.api.createGlobal).toHaveBeenCalledWith(expect.objectContaining({ dueDate: '2026-12-21T11:00:00.000Z' })));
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
