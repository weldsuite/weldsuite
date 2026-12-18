import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TasksVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';

const toggleById = vi.hoisted(() => vi.fn());
vi.mock('@/app/weldflow/lib/api-client', () => ({ tasksApi: { toggleById } }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/app/weldchat/hooks/use-entity-title', () => ({
  useEntityTitle: (_type: string, id: string) =>
    id === 'tsk_gone' ? { status: 'notfound', title: null } : { status: 'ok', title: id === 'tsk_1' ? 'Send the quote (renamed)' : null },
}));
vi.mock('@/components/object-panel/use-object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }) }));
vi.mock('@/components/object-panel/object-panel-registry', () => ({ resolveObjectPanel: () => ({ type: 'task' }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { VisualTasks, type TaskListLabels } from './visual-tasks';
import { ChatVisualActionsProvider } from './visual-actions-context';

const labels: TaskListLabels = {
  complete: (name) => `Mark “${name}” as done`,
  reopen: (name) => `Reopen “${name}”`,
  updateFailed: 'The task could not be updated.',
  overdue: 'Overdue',
  priority: { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent', critical: 'Critical' },
};

const visual: TasksVisual = {
  type: 'tasks',
  items: [
    { id: 'tsk_1', number: 1042, title: 'Send the quote', status: 'todo', priority: 'urgent', dueDate: '2020-01-01' },
    { id: 'tsk_gone', title: 'Deleted task', status: 'todo' },
  ],
};

function renderTasks(sampleRecords = false) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatVisualActionsProvider sampleRecords={sampleRecords}>
        <VisualTasks visual={visual} labels={labels} locale="en" />
      </ChatVisualActionsProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  toggleById.mockReset();
  toast.error.mockReset();
});

describe('task rows', () => {
  it('show the live title, the priority and an overdue date, and strike through a deleted task', () => {
    renderTasks();
    expect(screen.getByText('Send the quote (renamed)')).toBeTruthy();
    expect(screen.getByText('Urgent')).toBeTruthy();
    expect(screen.getByText(/Overdue/)).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'Mark “Deleted task” as done' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('tick a task off through WeldFlow and keep the status it answers', async () => {
    toggleById.mockResolvedValue({ success: true, data: { status: 'done' } });
    renderTasks();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark “Send the quote (renamed)” as done' }));
    await waitFor(() => expect(toggleById).toHaveBeenCalledWith('tsk_1', 'todo'));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Reopen “Send the quote (renamed)”' })).toBeTruthy());
  });

  it('put the box back and say so when the change fails', async () => {
    toggleById.mockResolvedValue({ success: false });
    renderTasks();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark “Send the quote (renamed)” as done' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The task could not be updated.'));
    expect(screen.getByRole('checkbox', { name: 'Mark “Send the quote (renamed)” as done' })).toBeTruthy();
  });

  it('only tick the row in the gallery, whose tasks do not exist', () => {
    renderTasks(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark “Send the quote” as done' }));
    expect(screen.getByRole('checkbox', { name: 'Reopen “Send the quote”' })).toBeTruthy();
    expect(toggleById).not.toHaveBeenCalled();
  });
});
