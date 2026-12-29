import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { TooltipProvider } from '@weldsuite/ui/components/tooltip';
import { formatHoursDecimalAsHm } from '@/lib/format-hours';
import { timeEntriesApi } from '@/app/weldflow/lib/api-client';

vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'prj_1' }) }));
vi.mock('@/contexts/task-dates-context', () => ({ useTaskDates: () => ({ write: (date?: Date) => date }) }));
vi.mock('@/app/weldcrm/task-dialog', () => ({ TaskDialog: () => null }));
vi.mock('@/components/entity-list', () => ({ FilterPills: () => null }));
vi.mock('./team-timesheet-view', () => ({ TeamTimesheetView: () => null }));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({
  useProjectPermissions: () => ({ isAdmin: false, isLoading: false }),
}));
vi.mock('@/app/weldflow/lib/api-client', () => ({
  timeEntriesApi: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  tasksApi: { listAllPages: vi.fn(async () => ({ success: true, data: [] })), create: vi.fn() },
  membersApi: { list: vi.fn(async () => ({ success: true, data: [] })) },
}));
vi.mock('@/hooks/queries/use-timer-queries', () => {
  const idle = () => ({ mutateAsync: vi.fn(), isPending: false });
  return {
    TimerAlreadyRunningError: class extends Error {},
    useRunningTimer: () => ({ data: null }),
    useElapsedSeconds: () => 0,
    useStartTimer: idle,
    useStopTimer: idle,
    useDiscardTimer: idle,
  };
});

import TimesheetPage from './page';

const copy = en.projects.projectTimesheets;
const page = en.sweep.weldflow.timesheetPage;

/** Opens the entry of today in the edit dialog. */
async function openEdit(user: ReturnType<typeof userEvent.setup>) {
  render(
    <I18nProvider initialLanguage="en">
      <TooltipProvider>
        <TimesheetPage />
      </TooltipProvider>
    </I18nProvider>,
  );
  await screen.findByTitle('Site visit');
  await user.click(screen.getByRole('button', { name: formatHoursDecimalAsHm(2.5) }));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  return screen.findByRole('dialog', { name: copy.editTimeEntry });
}

describe('logging time after closing an edit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(timeEntriesApi.list).mockResolvedValue({
      success: true,
      data: [
        { id: 'te_1', projectId: 'prj_1', userId: 'u_1', date: new Date().toISOString(), duration: 150, billable: true, status: 'draft', description: 'Site visit' },
      ],
    } as never);
    vi.mocked(timeEntriesApi.create).mockResolvedValue({ success: true, data: {} } as never);
  });

  it.each(['the cross', 'Escape'])('starts a new, empty entry after %s', async (how) => {
    const user = userEvent.setup();
    const edit = await openEdit(user);
    if (how === 'Escape') await user.keyboard('{Escape}');
    else await user.click(within(edit).getByRole('button', { name: en.common.actions.close }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: copy.editTimeEntry })).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: page.addEntry }));
    const dialog = await screen.findByRole('dialog', { name: copy.logTime });
    const description = within(dialog).getByPlaceholderText(page.addDescriptionPlaceholder);
    expect(description).toHaveValue('');
    await user.type(description, 'Phone call');
    await user.click(within(dialog).getByRole('button', { name: copy.durationFieldLabel }));
    await user.type(await screen.findByRole('textbox', { name: copy.hoursLabel }), '1.5');
    await user.click(within(dialog).getByRole('button', { name: page.logTime, hidden: true }));

    await waitFor(() => expect(timeEntriesApi.create).toHaveBeenCalledTimes(1));
    expect(timeEntriesApi.create).toHaveBeenCalledWith('prj_1', expect.objectContaining({ description: 'Phone call', durationMinutes: 90 }));
    expect(timeEntriesApi.update).not.toHaveBeenCalled();
  });

  it('saves what an edit clears, the linked task included', async () => {
    vi.mocked(timeEntriesApi.update).mockResolvedValue({ success: true, data: {} } as never);
    const user = userEvent.setup();
    const edit = await openEdit(user);
    await user.clear(within(edit).getByPlaceholderText(page.addDescriptionPlaceholder));
    await user.click(within(edit).getAllByRole('button').at(-1)!);

    await waitFor(() => expect(timeEntriesApi.update).toHaveBeenCalledTimes(1));
    expect(timeEntriesApi.update).toHaveBeenCalledWith(
      'prj_1',
      'te_1',
      expect.objectContaining({ taskId: null, description: null, startTime: null, endTime: null, durationMinutes: 150 }),
    );
  });
});
