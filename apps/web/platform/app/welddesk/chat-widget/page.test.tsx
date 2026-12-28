/**
 * Settings → Apps → WeldDesk → Chat widget: the widgets as a settings list
 * (framed table that keeps its header when empty), the search, the row menu,
 * and the create and delete dialogs.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({
  data: undefined as { data: unknown[] } | undefined,
  isLoading: false,
  create: vi.fn<(input: { widgetName: string }) => Promise<{ data?: { widgetId?: string } }>>(),
  remove: vi.fn<(id: string) => Promise<unknown>>(),
  navigate: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({}), useNavigate: () => state.navigate }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return {
    useI18n: () => ({
      t: english,
      format: (text: string, values: Record<string, string>) =>
        text.replace(/{(\w+)}/g, (_m, key: string) => values[key] ?? ''),
    }),
  };
});
vi.mock('@/app/settings/apps/welddesk/skeletons', () => ({
  DeskWidgetListSkeleton: () => <div data-testid="list-skeleton" />,
}));
vi.mock('@/hooks/queries/use-desk-queries', () => ({
  useDeskWidgets: () => ({ data: state.data, isLoading: state.isLoading }),
  useCreateDeskWidget: () => ({ mutateAsync: state.create, isPending: false }),
  useDeleteDeskWidget: () => ({ mutateAsync: state.remove, isPending: false }),
}));

import ChatWidgetPage from './page';

const tw = en.helpdesk.chatWidget;
const ROW_MENU = 'Open row actions';

async function openRowMenu(index: number) {
  const user = userEvent.setup();
  await user.click(screen.getAllByRole('button', { name: ROW_MENU })[index]!);
  return user;
}

beforeEach(() => {
  state.isLoading = false;
  state.navigate.mockReset();
  state.create.mockReset().mockResolvedValue({ data: { widgetId: 'wgt_new' } });
  state.remove.mockReset().mockResolvedValue(undefined);
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  state.data = {
    data: [
      { widgetId: 'wgt_site', widgetName: 'Main website', createdAt: '2026-03-04T10:00:00.000Z' },
      { widgetId: 'wgt_blog', widgetName: '', createdAt: '' },
    ],
  };
});

afterEach(() => cleanup());

describe('the widget list', () => {
  it('shows a skeleton while loading', () => {
    state.isLoading = true;
    render(<ChatWidgetPage />);
    expect(screen.getByTestId('list-skeleton')).toBeInTheDocument();
  });

  it('keeps the table with its headers and one muted line when there are no widgets', () => {
    state.data = undefined;
    render(<ChatWidgetPage />);
    expect(screen.getByText(tw.noWidgetsYet)).toBeInTheDocument();
    expect(screen.getByText(tw.name)).toBeInTheDocument();
    expect(screen.getByText(tw.widgetId)).toBeInTheDocument();
    expect(screen.getByText(tw.created)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: tw.newWidget })).toBeInTheDocument();
  });

  it('shows each widget: name, id and created date, or a dash without one', () => {
    render(<ChatWidgetPage />);
    expect(screen.getByText('Main website')).toBeInTheDocument();
    expect(screen.getByText('wgt_site')).toBeInTheDocument();
    expect(screen.getByText('wgt_blog')).toBeInTheDocument();
    expect(screen.getByText(tw.unnamedWidget)).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText(/2026/)).toBeInTheDocument();
  });

  it('narrows the list by name or id, and says when nothing matches', async () => {
    const user = userEvent.setup();
    render(<ChatWidgetPage />);
    const search = screen.getByRole('textbox', { name: tw.searchWidgets });
    await user.type(search, 'MAIN');
    expect(screen.getByText('Main website')).toBeInTheDocument();
    expect(screen.queryByText('wgt_blog')).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'wgt_blog');
    expect(screen.queryByText('Main website')).not.toBeInTheDocument();
    expect(screen.getByText('wgt_blog')).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'zzz');
    expect(screen.getByText(tw.noWidgetsMatch)).toBeInTheDocument();
    expect(screen.getByText(tw.name)).toBeInTheDocument();
  });

  it('opens a widget\'s editor from a click on its row', () => {
    render(<ChatWidgetPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Main website' }));
    expect(state.navigate).toHaveBeenCalledWith({
      to: '/settings/apps/welddesk/chat-widget/$widgetId',
      params: { widgetId: 'wgt_site' },
    });
  });
});

describe('deleting a widget', () => {
  it('deletes after confirming', async () => {
    render(<ChatWidgetPage />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: tw.delete }));
    expect(await screen.findByText(tw.deleteWidget)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: tw.delete }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('wgt_site'));
    expect(toast.success).toHaveBeenCalledWith(tw.widgetDeleted);
    await waitFor(() => expect(screen.queryByText(tw.deleteWidget)).not.toBeInTheDocument());
  });

  it('says so when the delete fails, and keeps the dialog open', async () => {
    state.remove.mockRejectedValueOnce(new Error('boom'));
    render(<ChatWidgetPage />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: tw.delete }));
    fireEvent.click(await screen.findByRole('button', { name: tw.delete }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tw.failedToDeleteWidget));
    expect(screen.getByText(tw.deleteWidget)).toBeInTheDocument();
  });

  it('can be cancelled', async () => {
    render(<ChatWidgetPage />);
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: tw.delete }));
    fireEvent.click(await screen.findByRole('button', { name: tw.cancel }));
    await waitFor(() => expect(screen.queryByText(tw.deleteWidget)).not.toBeInTheDocument());
    expect(state.remove).not.toHaveBeenCalled();
  });
});

describe('creating a widget', () => {
  const openDialog = async () => {
    fireEvent.click(screen.getByRole('button', { name: tw.newWidget }));
    return within(await screen.findByRole('dialog'));
  };

  it('creates it with the typed name and opens its editor', async () => {
    render(<ChatWidgetPage />);
    const dialog = await openDialog();
    fireEvent.change(dialog.getByLabelText(tw.widgetName), { target: { value: 'Shop' } });
    fireEvent.click(dialog.getByRole('button', { name: tw.createWidget }));
    await waitFor(() => expect(state.create).toHaveBeenCalledWith({ widgetName: 'Shop' }));
    expect(toast.success).toHaveBeenCalledWith(tw.widgetCreated);
    expect(state.navigate).toHaveBeenCalledWith({
      to: '/settings/apps/welddesk/chat-widget/$widgetId',
      params: { widgetId: 'wgt_new' },
    });
  });

  it('falls back to the default name, and creates on Enter', async () => {
    render(<ChatWidgetPage />);
    const dialog = await openDialog();
    fireEvent.keyDown(dialog.getByLabelText(tw.widgetName), { key: 'Enter' });
    await waitFor(() => expect(state.create).toHaveBeenCalledWith({ widgetName: tw.newWidget }));
  });

  it('does not open an editor when the answer has no widget id', async () => {
    state.create.mockResolvedValueOnce({});
    render(<ChatWidgetPage />);
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: tw.createWidget }));
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it('says so when creating fails', async () => {
    state.create.mockRejectedValueOnce(new Error('boom'));
    render(<ChatWidgetPage />);
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: tw.createWidget }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tw.failedToCreateWidget));
  });

  it('closes on cancel', async () => {
    render(<ChatWidgetPage />);
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('button', { name: tw.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
