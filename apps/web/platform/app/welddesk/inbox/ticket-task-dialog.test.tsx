/**
 * A task from a ticket opens the task dialog WeldFlow and WeldCRM use, starts
 * with the ticket's text and the agent, and is saved linked to the ticket:
 * a WeldFlow task in the project picked, a WeldCRM task on the ticket's person.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { DeskConversation } from '@/hooks/queries/use-desk-queries';

const m = vi.hoisted(() => ({
  dialogProps: null as Record<string, unknown> | null,
  saveData: {} as Record<string, unknown>,
  createGlobal: vi.fn(),
  createCrmTask: vi.fn(),
  person: null as { id: string; displayName: string; email: string; avatarUrl: string | null } | null,
  toastSuccess: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: strings } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: strings, language: 'en' }) };
});
vi.mock('sonner', () => ({ toast: { success: m.toastSuccess, error: vi.fn() } }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'user_agent' } }) }));
vi.mock('@/hooks/queries/use-desk-workspace-members', () => ({
  useDeskWorkspaceMembers: () => ({ data: [{ userId: 'user_agent', name: 'Daniel', picture: null }] }),
}));
vi.mock('@/hooks/queries/use-projects-queries', () => ({
  // The server's search: "Zebra" is past the first page, so only a search returns it.
  useProjects: ({ search }: { search?: string }) => ({
    data: { data: search ? [{ id: 'proj_zebra', name: 'Zebra' }] : [{ id: 'proj_support', name: 'Support' }] },
  }),
}));
vi.mock('@/app/weldflow/my-tasks/created-projects', () => ({
  projectPickerOption: (p: { id: string; name: string }) => ({ id: p.id, name: p.name }),
}));
vi.mock('@/app/weldflow/lib/api-client', () => ({ tasksApi: { createGlobal: m.createGlobal } }));
vi.mock('@/hooks/use-crm-tasks', () => ({
  useCreateTask: () => ({ mutate: m.createCrmTask, isPending: false }),
}));
vi.mock('@/components/objects/person/use-person-data', () => ({
  usePerson: (id: string) => ({ data: id && m.person ? { data: m.person } : undefined, isLoading: false }),
  usePeopleByEmails: (emails: string[]) => ({ data: emails.length && m.person ? { data: [m.person] } : undefined, isLoading: false }),
  usePeople: () => ({ data: { data: [{ id: 'per_anna', displayName: 'Anna' }] } }),
}));
vi.mock('@/components/objects/company/use-company-data', () => ({
  useCompanies: () => ({ data: { data: [{ id: 'comp_visser', name: 'Visser Groep' }] } }),
}));
// The shared dialog is WeldCRM's own (tested there): here it shows what it was given and saves on a click.
vi.mock('@/app/weldcrm/task-dialog', () => ({
  TaskDialog: (props: Record<string, unknown> & { onSave: (data: Record<string, unknown>) => void }) => {
    m.dialogProps = props;
    return (
      <button type="button" data-testid="save-task" onClick={() => props.onSave(m.saveData)}>
        save
      </button>
    );
  },
}));

import { TicketTaskDialog, type TicketTaskKind } from './ticket-task-dialog';

const conversation = {
  id: 'dconv_1',
  email: 'pieter@example.com',
  contactId: null,
} as unknown as DeskConversation;

function renderDialog(kind: TicketTaskKind, onOpenChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  render(
    <TicketTaskDialog
      kind={kind}
      open
      onOpenChange={onOpenChange}
      conversation={conversation}
      defaultTitle="#42 Charged twice"
      defaultDescription="I was charged twice."
    />,
    { wrapper },
  );
  return { onOpenChange };
}

beforeEach(() => {
  m.dialogProps = null;
  m.person = null;
  m.saveData = { title: '#42 Charged twice', status: 'todo', priority: 'medium', assigneeId: 'user_agent' };
  m.createGlobal.mockReset().mockResolvedValue({ success: true, data: { id: 'task_1' } });
  m.createCrmTask.mockReset();
  m.toastSuccess.mockReset();
});
afterEach(cleanup);

describe('TicketTaskDialog', () => {
  it('starts a WeldFlow task with the ticket’s text, the agent and the projects to pick from', () => {
    renderDialog('flow');

    expect(m.dialogProps).toMatchObject({
      defaultTitle: '#42 Charged twice',
      defaultDescription: 'I was charged twice.',
      defaultAssignee: 'user_agent',
      availableAssignees: [{ id: 'user_agent', name: 'Daniel', avatar: undefined }],
      availableCompanies: [{ id: 'proj_support', name: 'Support' }],
    });
  });

  it('saves a WeldFlow task linked to the ticket, in the project picked, and closes', async () => {
    const { onOpenChange } = renderDialog('flow');
    m.saveData = { ...m.saveData, linkedCompanyId: 'proj_support' };

    fireEvent.click(screen.getByTestId('save-task'));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(m.createGlobal).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'proj_support',
        title: '#42 Charged twice',
        sourceType: 'desk_conversation',
        sourceId: 'dconv_1',
      }),
    );
    expect(m.toastSuccess).toHaveBeenCalled();
  });

  it('finds a project on the server, and keeps the picked one when the search is cleared', async () => {
    renderDialog('flow');
    const search = () => m.dialogProps?.onRecordSearchChange as (query: string) => void;

    act(() => search()('zeb'));
    expect(m.dialogProps).toMatchObject({ availableCompanies: [{ id: 'proj_zebra', name: 'Zebra' }] });

    act(() => search()(''));
    m.saveData = { ...m.saveData, linkedCompanyId: 'proj_zebra' };
    fireEvent.click(screen.getByTestId('save-task'));
    await waitFor(() => expect(m.createGlobal).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'proj_zebra' })));
  });

  it('puts a WeldCRM task on the ticket’s person, who can’t be changed', () => {
    m.person = { id: 'per_pieter', displayName: 'Pieter Visser', email: 'pieter@example.com', avatarUrl: null };
    renderDialog('crm');

    expect(m.dialogProps).toMatchObject({
      lockedRecord: { id: 'per_pieter', name: 'Pieter Visser', avatar: undefined },
      hideRecord: false,
      recordRequired: false,
    });
    fireEvent.click(screen.getByTestId('save-task'));
    expect(m.createCrmTask).toHaveBeenCalledWith(
      expect.objectContaining({ personId: 'per_pieter', sourceType: 'desk_conversation', sourceId: 'dconv_1' }),
      expect.anything(),
    );
  });

  it('asks for a company or person when the customer isn’t in WeldCRM', () => {
    renderDialog('crm');

    expect(m.dialogProps).toMatchObject({
      recordRequired: true,
      availableCompanies: [{ id: 'comp_visser', name: 'Visser Groep', avatar: undefined }],
      availablePeople: [{ id: 'per_anna', name: 'Anna', avatar: undefined }],
    });
    m.saveData = { ...m.saveData, linkedCompanyId: 'comp_visser' };
    fireEvent.click(screen.getByTestId('save-task'));
    expect(m.createCrmTask).toHaveBeenCalledWith(
      expect.objectContaining({ linkedCompanyId: 'comp_visser', sourceId: 'dconv_1' }),
      expect.anything(),
    );
  });
});
