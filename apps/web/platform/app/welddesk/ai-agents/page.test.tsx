/**
 * WeldDesk voice agents: the agents as a framed table that keeps its header
 * when empty, the row menu, the editor dialog (create and edit) and the
 * delete confirmation.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { ReactNode } from 'react';
import type { DeskVoiceAgent } from './page';

const api = vi.hoisted(() => ({
  get: vi.fn<(path: string) => Promise<{ data: unknown[] }>>(),
  post: vi.fn<(path: string, body: unknown) => Promise<unknown>>(),
  patch: vi.fn<(path: string, body: unknown) => Promise<unknown>>(),
  delete: vi.fn<(path: string) => Promise<unknown>>(),
}));

const edition = vi.hoisted(() => ({ voiceAgent: true }));
vi.mock('@/lib/edition', () => ({ isFeatureAvailable: () => edition.voiceAgent }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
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
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: () => Promise.resolve(api) }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/app/settings/apps/skeletons', () => ({
  SettingsTabListSkeleton: () => <div data-testid="list-skeleton" />,
}));

import VoiceAgentsPage from './page';

const tv = en.helpdesk.voiceAgentsPage;
const ROW_MENU = 'Open row actions';

let agents: DeskVoiceAgent[];

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <VoiceAgentsPage />
    </QueryClientProvider>,
  );
}

async function openRowMenu(index: number) {
  const user = userEvent.setup();
  await user.click(screen.getAllByRole('button', { name: ROW_MENU })[index]!);
  return user;
}

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  agents = [
    {
      id: 'va_1',
      name: 'Support AI',
      systemPrompt: 'Answer politely',
      greeting: 'Hello there',
      telnyxAssistantId: 'asst_1',
      enabled: true,
      forwardToE164: '+31201234567',
      model: null,
      voice: null,
    },
    {
      id: 'va_2',
      name: 'Night AI',
      systemPrompt: 'Take a message',
      greeting: null,
      telnyxAssistantId: null,
      enabled: false,
      forwardToE164: null,
      model: null,
      voice: null,
    },
  ];
  api.get.mockReset().mockImplementation(async () => ({ data: agents }));
  api.post.mockReset().mockResolvedValue({ data: {} });
  api.patch.mockReset().mockResolvedValue({ data: {} });
  api.delete.mockReset().mockResolvedValue(undefined);
});

afterEach(() => cleanup());

describe('the voice agents list', () => {
  it('shows a skeleton while loading', () => {
    api.get.mockImplementation(() => new Promise(() => undefined));
    renderPage();
    expect(screen.getByTestId('list-skeleton')).toBeInTheDocument();
  });

  it('keeps the table with its headers and one muted line when there are no agents', async () => {
    agents = [];
    renderPage();
    expect(await screen.findByText(tv.emptyTitle)).toBeInTheDocument();
    const { sync, ...columns } = tv.columns;
    // Telnyx's column shows only with a Telnyx assistant in the list.
    expect(screen.queryByText(sync)).not.toBeInTheDocument();
    for (const column of Object.values(columns)) expect(screen.getByText(column)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: tv.newAgent })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: tv.phoneSettings })).toHaveAttribute('href', '/settings/apps/welddesk/phone');
  });

  it('shows each agent: prompt, status, transfer number and whether it is synced', async () => {
    renderPage();
    expect(await screen.findByText('Support AI')).toBeInTheDocument();
    expect(screen.getByText('Answer politely')).toBeInTheDocument();
    expect(screen.getByText(tv.enabled)).toBeInTheDocument();
    expect(screen.getByText(tv.disabled)).toBeInTheDocument();
    expect(screen.getByText('+31201234567')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText(tv.syncedToTelnyx)).toBeInTheDocument();
    expect(screen.getByText(tv.notSynced)).toBeInTheDocument();
  });
});

describe('the editor', () => {
  it('creates an agent from the defaults, trimming what is typed', async () => {
    renderPage();
    await screen.findByText('Support AI');
    fireEvent.click(screen.getByRole('button', { name: tv.newAgent }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(tv.newTitle)).toBeInTheDocument();
    const save = dialog.getByRole('button', { name: en.common.actions.save });
    fireEvent.change(dialog.getByLabelText(tv.name), { target: { value: '  Billing AI ' } });
    fireEvent.change(dialog.getByLabelText(tv.transferToLabel), { target: { value: ' +31207654321 ' } });
    fireEvent.change(dialog.getByLabelText(tv.greeting), { target: { value: '' } });
    fireEvent.click(dialog.getByRole('switch'));
    fireEvent.click(save);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/desk/phone/agents', {
      name: 'Billing AI',
      systemPrompt: tv.defaultSystemPrompt,
      greeting: null,
      enabled: false,
      forwardToE164: '+31207654321',
      voice: null,
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(tv.created));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('cannot be saved without a name or a prompt', async () => {
    renderPage();
    await screen.findByText('Support AI');
    fireEvent.click(screen.getByRole('button', { name: tv.newAgent }));
    const dialog = within(await screen.findByRole('dialog'));
    const save = dialog.getByRole('button', { name: en.common.actions.save });
    expect(save).toBeDisabled();
    fireEvent.change(dialog.getByLabelText(tv.name), { target: { value: 'X' } });
    expect(save).toBeEnabled();
    fireEvent.change(dialog.getByLabelText(tv.systemPrompt), { target: { value: '   ' } });
    expect(save).toBeDisabled();
  });

  it('edits an agent from the row menu and patches it', async () => {
    renderPage();
    await screen.findByText('Support AI');
    const user = await openRowMenu(0);
    await user.click(await screen.findByRole('menuitem', { name: en.common.actions.edit }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(tv.editTitle)).toBeInTheDocument();
    expect(dialog.getByLabelText(tv.name)).toHaveValue('Support AI');
    expect(dialog.getByLabelText(tv.greeting)).toHaveValue('Hello there');
    expect(dialog.getByLabelText(tv.transferToLabel)).toHaveValue('+31201234567');
    fireEvent.change(dialog.getByLabelText(tv.name), { target: { value: 'Support AI 2' } });
    fireEvent.click(dialog.getByRole('button', { name: en.common.actions.save }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch).toHaveBeenCalledWith('/desk/phone/agents/va_1', expect.objectContaining({ name: 'Support AI 2', enabled: true }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(tv.updated));
  });

  it('opens from a click on the row, with empty fields for an agent without a greeting or number', async () => {
    renderPage();
    await screen.findByText('Night AI');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Night AI' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByLabelText(tv.greeting)).toHaveValue('');
    expect(dialog.getByLabelText(tv.transferToLabel)).toHaveValue('');
    expect(dialog.getByRole('switch')).not.toBeChecked();
  });

  it('shows the error message when saving fails, and a fallback without one', async () => {
    api.post.mockRejectedValueOnce(new Error('Quota reached')).mockRejectedValueOnce(new Error(''));
    renderPage();
    await screen.findByText('Support AI');
    fireEvent.click(screen.getByRole('button', { name: tv.newAgent }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText(tv.name), { target: { value: 'Billing AI' } });
    fireEvent.click(dialog.getByRole('button', { name: en.common.actions.save }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Quota reached'));
    fireEvent.click(dialog.getByRole('button', { name: en.common.actions.save }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tv.saveFailed));
  });

  it('closes on cancel', async () => {
    renderPage();
    await screen.findByText('Support AI');
    fireEvent.click(screen.getByRole('button', { name: tv.newAgent }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('the voice of an agent', () => {
  it('is saved where the server speaks, the standard one as none', async () => {
    edition.voiceAgent = true;
    agents[0]!.voice = 'voice_3145';
    renderPage();
    await screen.findByText('Support AI');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Support AI' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByLabelText(tv.voice)).toHaveTextContent('Lotte');
    fireEvent.keyDown(dialog.getByLabelText(tv.voice), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: tv.voiceDefault }));
    fireEvent.click(dialog.getByRole('button', { name: en.common.actions.save }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/desk/phone/agents/va_1', expect.objectContaining({ voice: null })));
  });

  it('is left alone elsewhere', async () => {
    edition.voiceAgent = false;
    renderPage();
    await screen.findByText('Support AI');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Support AI' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.queryByLabelText(tv.voice)).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: en.common.actions.save }));
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.patch.mock.calls[0]![1]).not.toHaveProperty('voice');
  });
});

describe('deleting an agent', () => {
  it('deletes after confirming', async () => {
    renderPage();
    await screen.findByText('Night AI');
    const user = await openRowMenu(1);
    await user.click(await screen.findByRole('menuitem', { name: tv.deleteConfirm }));
    expect(await screen.findByText(tv.deleteDescription.replace('{name}', 'Night AI'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: tv.deleteConfirm }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/desk/phone/agents/va_2'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(tv.deleted));
  });

  it('shows the error message, or a fallback, when the delete fails', async () => {
    api.delete.mockRejectedValueOnce(new Error('In use by a number')).mockRejectedValueOnce(new Error(''));
    renderPage();
    await screen.findByText('Night AI');
    const user = await openRowMenu(1);
    await user.click(await screen.findByRole('menuitem', { name: tv.deleteConfirm }));
    fireEvent.click(await screen.findByRole('button', { name: tv.deleteConfirm }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('In use by a number'));
    fireEvent.click(screen.getByRole('button', { name: tv.deleteConfirm }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tv.deleteFailed));
  });

  it('can be cancelled', async () => {
    renderPage();
    await screen.findByText('Night AI');
    const user = await openRowMenu(1);
    await user.click(await screen.findByRole('menuitem', { name: tv.deleteConfirm }));
    fireEvent.click(await screen.findByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByText(tv.deleteTitle)).not.toBeInTheDocument());
    expect(api.delete).not.toHaveBeenCalled();
  });
});
