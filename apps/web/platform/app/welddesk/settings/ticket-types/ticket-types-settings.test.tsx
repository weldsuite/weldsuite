/**
 * The ticket types settings page: the types as a framed table that keeps its
 * header when empty, the on/off switch, the row menu and the editor, which
 * creates or updates through the page.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { ReactNode } from 'react';
import type { TicketTypeConfig } from '@/hooks/queries/use-helpdesk-queries';

const state = vi.hoisted(() => ({
  data: undefined as unknown[] | undefined,
  isLoading: false,
  create: vi.fn<(input: unknown) => Promise<unknown>>(),
  update: vi.fn<(input: Record<string, unknown>) => Promise<unknown>>(),
  remove: vi.fn<(id: string) => Promise<unknown>>(),
  breadcrumbs: vi.fn(),
  saved: [] as boolean[],
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english }) };
});
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: state.breadcrumbs }));
vi.mock('@/app/settings/apps/skeletons', () => ({
  SettingsTabListSkeleton: () => <div data-testid="list-skeleton" />,
}));
vi.mock('@/hooks/queries/use-helpdesk-queries', () => ({
  useTicketTypes: () => ({ data: state.data, isLoading: state.isLoading }),
  useCreateTicketType: () => ({ mutateAsync: state.create }),
  useUpdateTicketType: () => ({ mutateAsync: state.update }),
  useDeleteTicketType: () => ({ mutateAsync: state.remove }),
}));
// The editor has its own tests; here only what the page does with its save.
vi.mock('./ticket-type-editor', () => ({
  TicketTypeEditor: ({
    open,
    editingType,
    onSave,
  }: {
    open: boolean;
    editingType: { name: string } | null;
    onSave: (type: TicketTypeConfig) => Promise<boolean>;
  }) =>
    open ? (
      <div data-testid="type-editor">
        <span>{editingType ? `editing ${editingType.name}` : 'new type'}</span>
        <button
          type="button"
          onClick={() =>
            void onSave({ id: 'ttyp_x', name: 'Saved', fields: [], sortOrder: 0, isActive: true, createdAt: '', updatedAt: '' } as TicketTypeConfig).then(
              (ok) => state.saved.push(ok),
            )
          }
        >
          save editor
        </button>
      </div>
    ) : null,
}));

import { TicketTypesSettings } from './ticket-types-settings';

const ttp = en.helpdesk.ticketTypesPage;
const tts = en.helpdesk.ticketTypesSettings;
const ROW_MENU = 'Open row actions';

const type = (id: string, extra: Partial<TicketTypeConfig> = {}): TicketTypeConfig =>
  ({
    id,
    name: `Type ${id}`,
    fields: [],
    sortOrder: 0,
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  }) as TicketTypeConfig;

async function openRowMenu(index: number) {
  const user = userEvent.setup();
  await user.click(screen.getAllByRole('button', { name: ROW_MENU })[index]!);
  return user;
}

beforeEach(() => {
  state.isLoading = false;
  state.saved = [];
  state.breadcrumbs.mockReset();
  state.create.mockReset().mockResolvedValue({});
  state.update.mockReset().mockResolvedValue({});
  state.remove.mockReset().mockResolvedValue(undefined);
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  state.data = [
    type('a', {
      name: 'Bug',
      description: 'Something is broken',
      icon: 'bug',
      color: '#ff0000',
      fields: [
        { id: 'f1', name: 'Steps' },
        { id: 'f2', name: 'Version' },
      ] as unknown as TicketTypeConfig['fields'],
    }),
    type('b', { name: 'Question', isActive: false, icon: 'unknown-icon', fields: undefined as unknown as TicketTypeConfig['fields'] }),
    type('c', { name: 'Plain' }),
  ];
});

afterEach(() => cleanup());

describe('the ticket types list', () => {
  it('sets the breadcrumbs', () => {
    render(<TicketTypesSettings />);
    expect(state.breadcrumbs).toHaveBeenCalledWith([
      { label: ttp.helpdeskBreadcrumb, href: '/welddesk' },
      { label: ttp.settingsBreadcrumb },
      { label: ttp.breadcrumb },
    ]);
  });

  it('shows a skeleton while loading', () => {
    state.isLoading = true;
    render(<TicketTypesSettings />);
    expect(screen.getByTestId('list-skeleton')).toBeInTheDocument();
  });

  it('keeps the table with its headers and one muted line when there are no types', () => {
    state.data = undefined;
    render(<TicketTypesSettings />);
    expect(screen.getByText(ttp.noTicketTypesTitle)).toBeInTheDocument();
    expect(screen.getByText(ttp.columns.type)).toBeInTheDocument();
    expect(screen.getByText(ttp.columns.fields)).toBeInTheDocument();
    expect(screen.getByText(ttp.columns.active)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ttp.createType })).toBeInTheDocument();
  });

  it('shows each type: name, description or a placeholder, colour and field count', () => {
    render(<TicketTypesSettings />);
    expect(screen.getByText('Bug')).toBeInTheDocument();
    expect(screen.getByText('Something is broken')).toBeInTheDocument();
    expect(screen.getAllByText(ttp.noDescription)).toHaveLength(2);
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getAllByText('0')).toHaveLength(2);
    expect(screen.getByText('Bug').closest('div')?.previousElementSibling).toHaveStyle({ color: 'rgb(255, 0, 0)' });
    expect(screen.getByRole('switch', { name: 'Turn Question on or off' })).not.toBeChecked();
    // No back arrow: the pages next to it in the menu have none.
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('switching a type', () => {
  it('turns a type on and says so', async () => {
    render(<TicketTypesSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Turn Question on or off' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: 'b', isActive: true }));
    expect(toast.success).toHaveBeenCalledWith('Question enabled');
  });

  it('turns a type off and says so', async () => {
    render(<TicketTypesSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Turn Bug on or off' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: 'a', isActive: false }));
    expect(toast.success).toHaveBeenCalledWith('Bug disabled');
  });

  it('says so when it cannot be saved', async () => {
    state.update.mockRejectedValueOnce(new Error('boom'));
    render(<TicketTypesSettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Turn Bug on or off' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tts.failedToUpdateTicketType));
  });
});

describe('the editor', () => {
  it('creates a type through the page', async () => {
    render(<TicketTypesSettings />);
    fireEvent.click(screen.getByRole('button', { name: ttp.createType }));
    expect(await screen.findByText('new type')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save editor' }));
    await waitFor(() => expect(state.create).toHaveBeenCalledWith(expect.objectContaining({ id: 'ttyp_x' })));
    await waitFor(() => expect(state.saved).toEqual([true]));
    expect(state.update).not.toHaveBeenCalled();
  });

  it('updates the type it was opened with, from the row menu or a click on the row', async () => {
    render(<TicketTypesSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: en.common.actions.edit }));
    expect(await screen.findByText('editing Bug')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save editor' }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'ttyp_x' })));
    expect(state.create).not.toHaveBeenCalled();
    cleanup();

    render(<TicketTypesSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Plain' }));
    expect(await screen.findByText('editing Plain')).toBeInTheDocument();
  });

  it('tells the editor the write failed, naming create or update', async () => {
    state.create.mockRejectedValueOnce(new Error('boom'));
    render(<TicketTypesSettings />);
    fireEvent.click(screen.getByRole('button', { name: ttp.createType }));
    fireEvent.click(await screen.findByRole('button', { name: 'save editor' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tts.failedToCreateTicketType));
    await waitFor(() => expect(state.saved).toEqual([false]));
    cleanup();

    state.update.mockRejectedValueOnce(new Error('boom'));
    render(<TicketTypesSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Bug' }));
    fireEvent.click(await screen.findByRole('button', { name: 'save editor' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tts.failedToUpdateTicketType));
  });
});

describe('deleting a type', () => {
  it('deletes after confirming', async () => {
    render(<TicketTypesSettings />);
    const user = await openRowMenu(1);
    await user.click(await screen.findByRole('menuitem', { name: ttp.deleteConfirm }));
    expect(await screen.findByText(ttp.deleteTitle)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: ttp.deleteConfirm }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('b'));
    expect(toast.success).toHaveBeenCalledWith(tts.ticketTypeDeleted);
    await waitFor(() => expect(screen.queryByText(ttp.deleteTitle)).not.toBeInTheDocument());
  });

  it('keeps the dialog open when the delete fails', async () => {
    state.remove.mockRejectedValueOnce(new Error('boom'));
    render(<TicketTypesSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: ttp.deleteConfirm }));
    fireEvent.click(await screen.findByRole('button', { name: ttp.deleteConfirm }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tts.failedToDeleteTicketType));
    expect(screen.getByText(ttp.deleteTitle)).toBeInTheDocument();
  });

  it('can be cancelled', async () => {
    render(<TicketTypesSettings />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: ttp.deleteConfirm }));
    fireEvent.click(await screen.findByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByText(ttp.deleteTitle)).not.toBeInTheDocument());
    expect(state.remove).not.toHaveBeenCalled();
  });
});
