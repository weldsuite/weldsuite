import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { DeskConversation } from '@/hooks/queries/use-desk-queries';
import { ConversationHeader } from './conversation-header';

const manage = vi.hoisted(() => ({ mutateAsync: vi.fn(async () => undefined), isPending: false }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@/hooks/queries/use-desk-queries', () => ({ useManageDeskConversation: () => manage }));
// The other actions have their own tests; this one is about the header's own.
vi.mock('./translation/translate-toggle', () => ({ TranslateLanguageBadge: () => null }));
vi.mock('./conversation-link-menu', () => ({ ConversationLinkMenu: () => null }));
vi.mock('./create-ticket-action', () => ({ CreateTicketAction: () => null }));
vi.mock('@/components/welddesk/phone/desk-call-button', () => ({ DeskCallButton: () => null }));

const th = en.deskInbox2.header;

function conversation(overrides: Partial<DeskConversation> = {}): DeskConversation {
  return { id: 'dconv_1', title: 'Order question', state: 'open', assigneeId: null, ...overrides } as DeskConversation;
}

afterEach(() => {
  cleanup();
  manage.mutateAsync.mockClear();
});

describe('ConversationHeader', () => {
  it('closes an open conversation with its Close button', () => {
    render(<ConversationHeader onBack={vi.fn()} conversation={conversation()} />);

    fireEvent.click(screen.getByRole('button', { name: th.close }));
    expect(manage.mutateAsync).toHaveBeenCalledWith({ id: 'dconv_1', data: { action: 'close' } });
  });

  it('takes a double click as one', () => {
    render(<ConversationHeader onBack={vi.fn()} conversation={conversation()} />);

    const close = screen.getByRole('button', { name: th.close });
    fireEvent.click(close, { detail: 1 });
    fireEvent.click(close, { detail: 1 });
    fireEvent.click(close, { detail: 2 });
    expect(manage.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('can be tried again after a failure', async () => {
    manage.mutateAsync.mockRejectedValueOnce(new Error('offline'));
    render(<ConversationHeader onBack={vi.fn()} conversation={conversation()} />);

    fireEvent.click(screen.getByRole('button', { name: th.close }));
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(th.manageError));
    fireEvent.click(screen.getByRole('button', { name: th.close }));
    expect(manage.mutateAsync).toHaveBeenCalledTimes(2);
  });

  it('offers to reopen a closed conversation, and has no Assign button of its own', () => {
    render(<ConversationHeader onBack={vi.fn()} conversation={conversation({ state: 'closed', assigneeId: 'user_ann' })} />);

    fireEvent.click(screen.getByRole('button', { name: th.reopen }));
    expect(manage.mutateAsync).toHaveBeenCalledWith({ id: 'dconv_1', data: { action: 'open' } });
    // Assign lives in the Actions menu (AssignSubmenu).
    expect(screen.queryByRole('button', { name: th.assign })).toBeNull();
  });

  it('shows no details toggle unless the pane offers one', () => {
    render(<ConversationHeader onBack={vi.fn()} conversation={conversation()} />);

    expect(screen.queryByRole('button', { name: th.showDetails })).toBeNull();
    expect(screen.queryByRole('button', { name: th.hideDetails })).toBeNull();
  });

  it('labels the details toggle by its state and calls it on click', () => {
    const onToggleDetails = vi.fn();
    const { rerender } = render(<ConversationHeader onBack={vi.fn()} conversation={conversation()} onToggleDetails={onToggleDetails} />);

    const show = screen.getByRole('button', { name: th.showDetails });
    expect(show.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(show);
    expect(onToggleDetails).toHaveBeenCalledTimes(1);

    rerender(<ConversationHeader onBack={vi.fn()} conversation={conversation()} detailsOpen onToggleDetails={onToggleDetails} />);
    expect(screen.getByRole('button', { name: th.hideDetails }).getAttribute('aria-pressed')).toBe('true');
  });
});
