import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({ sendNow: vi.fn(), emails: [] as unknown[] }));

vi.mock('../lib/api-client', () => ({ mailApi: { scheduled: { sendNow: mocks.sendNow } } }));
vi.mock('../lib/use-notify-send-error', () => ({ useNotifySendError: () => vi.fn() }));
vi.mock('../components/cancel-scheduled-dialog', () => ({
  useCancelScheduledEmail: () => ({ requestCancel: vi.fn(), dialog: null }),
}));
vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useScheduledEmails: () => ({ data: { data: mocks.emails }, isLoading: false }),
}));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english }) };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ScheduledClient } from './scheduled-client';

const ts = en.mail.scheduled;
const email = (id: string, subject: string, days: number) => ({
  id,
  accountId: 'acc_1',
  to: ['anna@example.com'],
  subject,
  scheduledFor: new Date(Date.now() + days * 86_400_000).toISOString(),
  sendStatus: 'scheduled',
  createdAt: new Date().toISOString(),
});
const page = () => (
  <QueryClientProvider client={new QueryClient()}>
    <ScheduledClient />
  </QueryClientProvider>
);
const cardOf = (subject: string) => within(screen.getByText(subject).closest('[data-slot="card"]') as HTMLElement);

describe('ScheduledClient · send now', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.emails = [email('msg_1', 'First', 2), email('msg_2', 'Second', 3)];
  });

  it('sends once however often the button is pressed', async () => {
    let finish: (value: { success: boolean }) => void = () => undefined;
    mocks.sendNow.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(page());

    await userEvent.click(cardOf('First').getByRole('button', { name: ts.sendNow }));
    const sending = cardOf('First').getByRole('button', { name: ts.sending });
    expect(sending).toBeDisabled();
    expect(cardOf('First').getByRole('button', { name: ts.cancel })).toBeDisabled();
    await userEvent.click(sending);
    await act(async () => finish({ success: true }));

    expect(mocks.sendNow).toHaveBeenCalledTimes(1);
  });

  it('keeps the sent email in place, so the next one does not move under the mouse', async () => {
    mocks.sendNow.mockResolvedValue({ success: true });
    const { rerender } = render(page());
    await userEvent.click(cardOf('First').getByRole('button', { name: ts.sendNow }));
    // The refetched list no longer holds it.
    mocks.emails = [mocks.emails[1]];
    rerender(page());

    expect(screen.getAllByText(/First|Second/).map((node) => node.textContent)).toEqual(['First', 'Second']);
    expect(cardOf('First').getByText(ts.sent)).toBeInTheDocument();
    expect(cardOf('First').queryByRole('button')).toBeNull();
  });

  it('can be sent again after a failure', async () => {
    mocks.sendNow.mockResolvedValue({ success: false });
    render(page());
    await userEvent.click(cardOf('First').getByRole('button', { name: ts.sendNow }));
    expect(cardOf('First').getByRole('button', { name: ts.sendNow })).toBeEnabled();
  });
});
