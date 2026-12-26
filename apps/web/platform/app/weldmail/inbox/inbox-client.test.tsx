import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { I18nProvider } from '@/lib/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

const api = vi.hoisted(() => ({ schedule: vi.fn(), send: vi.fn(), upload: vi.fn(), notify: vi.fn() }));

vi.mock('../lib/api-client', () => ({
  mailApi: { scheduled: { schedule: api.schedule }, messages: { send: api.send, get: vi.fn() } },
}));
vi.mock('../lib/upload-attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/upload-attachments')>()),
  uploadMailAttachments: api.upload,
}));
vi.mock('../lib/use-notify-send-error', () => ({ useNotifySendError: () => api.notify }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({}) }) }));
vi.mock('@/hooks/queries/use-mail-queries', () => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn() });
  return {
    useMarkMailRead: mutation,
    useToggleMailStar: mutation,
    useMoveToTrash: mutation,
    useArchiveMailMessage: mutation,
  };
});
vi.mock('../components/template-picker', () => ({ TemplatePicker: () => null }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { InboxClient } from './inbox-client';

const texts = en.mail.inboxPage;

async function compose() {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <InboxClient
          initialMessages={[]}
          folders={[]}
          currentFolder="Inbox"
          activeAccount={{ id: 'acc_1', email: 'me@acme.test', displayName: 'Me' }}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
  await user.click(screen.getByTestId('inbox-compose-btn'));
  return user;
}

async function write(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByPlaceholderText(en.sweep.weldmail.compose.to), 'jamie@example.com');
  await user.type(screen.getByPlaceholderText(en.sweep.weldmail.compose.subject), 'Quote');
  await user.type(screen.getByPlaceholderText(en.sweep.weldmail.compose.enterText), 'Hello');
}

async function pickOneHour(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTitle(en.sweep.weldmail.compose.scheduleSend));
  await user.click(await screen.findByText(texts.scheduleIn1Hour));
}

const button = (name: string) => screen.getByRole('button', { name });

describe('the compose form of the inbox page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.schedule.mockResolvedValue({ success: true, data: {} });
    api.send.mockResolvedValue({ success: true, data: {} });
    api.upload.mockResolvedValue([{ filename: 'a.txt', contentType: 'text/plain', size: 1, fileKey: 'key_a' }]);
  });

  it('schedules the mail with the server, and says so only then', async () => {
    const user = await compose();
    await write(user);
    await pickOneHour(user);
    expect(toast.success).not.toHaveBeenCalled();

    await user.click(button(en.mail.floatingCompose.schedule));
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
    const [data] = api.schedule.mock.calls[0];
    expect(data).toMatchObject({ accountId: 'acc_1', to: ['jamie@example.com'], subject: 'Quote', body: 'Hello' });
    expect(data.scheduledFor.getTime()).toBeGreaterThan(Date.now());
    expect(api.send).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue('Quote')).toBeNull();
  });

  it('keeps the mail and its time when scheduling fails', async () => {
    api.schedule.mockResolvedValue({ success: false, error: 'no' });
    const user = await compose();
    await write(user);
    await pickOneHour(user);
    await user.click(button(en.mail.floatingCompose.schedule));

    await waitFor(() => expect(api.notify).toHaveBeenCalledOnce());
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Quote')).toBeInTheDocument();
    expect(button(en.mail.floatingCompose.schedule)).toBeEnabled();
  });

  it('sends the attached files along', async () => {
    const user = await compose();
    await write(user);
    const file = new File(['a'], 'a.txt', { type: 'text/plain' });
    await user.upload(document.querySelector<HTMLInputElement>('input[type=file]')!, file);
    await user.click(button(en.mail.compose.send));

    await waitFor(() => expect(api.send).toHaveBeenCalledOnce());
    expect(api.upload.mock.calls[0].slice(1)).toEqual(['acc_1', [file]]);
    expect(api.send.mock.calls[0][1].attachments).toEqual([expect.objectContaining({ fileKey: 'key_a' })]);
  });

  it('does not send without a file that failed to upload', async () => {
    api.upload.mockRejectedValue(new Error('offline'));
    const user = await compose();
    await write(user);
    await user.upload(document.querySelector<HTMLInputElement>('input[type=file]')!, new File(['a'], 'a.txt'));
    await user.click(button(en.mail.compose.send));

    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    expect(api.send).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Quote')).toBeInTheDocument();
  });
});
