import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { I18nProvider } from '@/lib/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

const api = vi.hoisted(() => ({ schedule: vi.fn(), send: vi.fn(), upload: vi.fn(), notify: vi.fn(), remind: vi.fn() }));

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
    useSetMailFollowUp: () => ({ mutateAsync: api.remind }),
  };
});
vi.mock('../components/template-picker', () => ({ TemplatePicker: () => null }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { InboxClient } from './inbox-client';

const texts = en.mail.inboxPage;

function renderInbox(messages: object[] = []) {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <InboxClient
          initialMessages={messages as unknown as Parameters<typeof InboxClient>[0]['initialMessages']}
          folders={[]}
          currentFolder="Inbox"
          activeAccount={{ id: 'acc_1', email: 'me@acme.test', displayName: 'Me' }}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return user;
}

async function compose() {
  const user = renderInbox();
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
    api.schedule.mockResolvedValue({ success: true, data: { messageId: 'msg_new' } });
    api.send.mockResolvedValue({ success: true, data: { messageId: 'msg_new' } });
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

  it('starts the next mail clean after one was thrown away', async () => {
    const user = await compose();
    await write(user);
    await user.upload(document.querySelector<HTMLInputElement>('input[type=file]')!, new File(['a'], 'a.txt'));
    await pickOneHour(user);
    await user.click(screen.getAllByRole('button', { name: en.common.actions.close })[0]);

    await user.click(screen.getByTestId('inbox-compose-btn'));
    expect(screen.queryByText('a.txt')).toBeNull();
    await write(user);
    await user.click(button(en.mail.compose.send));
    await waitFor(() => expect(api.send).toHaveBeenCalledOnce());
    expect(api.schedule).not.toHaveBeenCalled();
    expect(api.upload).not.toHaveBeenCalled();
  });

  describe('with a mail open', () => {
    const file = new File(['a'], 'a.txt', { type: 'text/plain' });

    async function openReply() {
      const mail = { id: 'msg_1', subject: 'Hi', from: 'Ana', fromEmail: 'ana@example.com', to: [], bodyText: 'Text' };
      const user = renderInbox([{ ...mail, labels: [], date: new Date(), isRead: true }]);
      await user.click(screen.getByRole('button', { name: 'Hi' }));
      await user.click(screen.getByTitle(texts.replyAction));
      return user;
    }

    it('sends the reply with its files', async () => {
      const user = await openReply();
      await user.type(screen.getByPlaceholderText(en.sweep.weldmail.compose.typeYourReply), 'Thanks');
      await user.upload(screen.getByTestId('inbox-reply-attach-input'), file);
      await user.click(button(en.mail.compose.send));

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(texts.replySentSuccessfully));
      expect(api.upload.mock.calls[0][2]).toEqual([file]);
      expect(api.send.mock.calls[0]).toEqual([
        'acc_1',
        expect.objectContaining({ to: ['ana@example.com'], subject: 'Re: Hi', body: 'Thanks' }),
      ]);
      expect(screen.queryByText('a.txt')).toBeNull();
    });

    it('sets the reminder asked for in the reply', async () => {
      const user = await openReply();
      await user.type(screen.getByPlaceholderText(en.sweep.weldmail.compose.typeYourReply), 'Thanks');
      await user.click(screen.getByTitle(en.mail.followUp.set));
      await user.click(await screen.findByRole('menuitemradio', { name: en.mail.followUp.afterOneDay }));
      await user.click(button(en.mail.compose.send));

      await waitFor(() => expect(api.remind).toHaveBeenCalledOnce());
      expect(api.remind.mock.calls[0][0].messageId).toBe('msg_new');
      expect(new Date(api.remind.mock.calls[0][0].remindAt).getTime()).toBeGreaterThan(Date.now());
    });

    it('does not take the files of a discarded reply to the next one', async () => {
      const user = await openReply();
      await user.upload(screen.getByTestId('inbox-reply-attach-input'), file);
      expect(screen.getByText('a.txt')).toBeInTheDocument();
      await user.click(screen.getByTitle(en.mail.messageDetail.deleteDraft));

      await user.click(screen.getByTitle(texts.replyAction));
      expect(screen.queryByText('a.txt')).toBeNull();
    });

    it('attaches the pictures picked with "Insert photo"', async () => {
      const user = await openReply();
      const photo = new File(['p'], 'photo.png', { type: 'image/png' });
      // The picker is an input the page never mounts: answer it as a person would.
      const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
        Object.defineProperty(this, 'files', { value: [photo] });
        this.dispatchEvent(new Event('change'));
      });
      await user.click(screen.getByTitle(en.sweep.weldmail.compose.insertPhoto));
      click.mockRestore();
      expect(await screen.findByText('photo.png')).toBeInTheDocument();
    });

    it('moves the files to the popup, which sends its own', async () => {
      const user = await openReply();
      await user.type(screen.getByPlaceholderText(en.sweep.weldmail.compose.typeYourReply), 'Thanks');
      await user.upload(screen.getByTestId('inbox-reply-attach-input'), file);
      await user.click(screen.getByTitle(en.mail.followUp.set));
      await user.click(await screen.findByRole('menuitemradio', { name: en.mail.followUp.afterOneDay }));
      await user.click(screen.getByTitle(en.sweep.weldmail.compose.popOutReply));
      const extra = new File(['b'], 'b.txt', { type: 'text/plain' });
      await user.upload(screen.getByTestId('inbox-popup-attach-input'), extra);
      await user.click(screen.getAllByRole('button', { name: en.mail.compose.send }).at(-1)!);

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(texts.emailSent));
      expect(api.upload.mock.calls[0][2]).toEqual([file, extra]);
      expect(api.remind).toHaveBeenCalledWith(expect.objectContaining({ messageId: 'msg_new' }));
      expect(screen.queryByTestId('inbox-popup-attach-input')).toBeNull();
    });
  });
});
