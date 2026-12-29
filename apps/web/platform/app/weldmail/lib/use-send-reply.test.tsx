import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useSendReply, type OutgoingReply } from './use-send-reply';

const mocks = vi.hoisted(() => ({
  reply: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  notify: vi.fn(),
  followUp: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('./api-client', () => ({ mailApi: { messages: { reply: mocks.reply } } }));
vi.mock('./use-notify-send-error', () => ({ useNotifySendError: () => mocks.notify }));
vi.mock('./use-follow-up-after-send', () => ({ useFollowUpAfterSend: () => mocks.followUp }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

const TARGET = {
  id: 'msg_1',
  from: 'Mirjam',
  fromEmail: 'mirjam@bakker.test',
  to: ['info@acme.test'],
  cc: [],
  date: new Date('2026-12-01T10:00:00Z'),
  bodyHtml: '<p>Can you come on Tuesday?</p>',
} as unknown as OutgoingReply['target'];
const SIGNATURE = { id: 'sig_1', content: '<p>Kind regards, Eva</p>', position: 'above_quote' } as unknown as Parameters<
  ReturnType<typeof useSendReply>['sendDraft']
>[1];

function setup() {
  const setIsSending = vi.fn();
  const onSent = vi.fn();
  const { result } = renderHook(() =>
    useSendReply({
      accountId: 'macc_1',
      accountEmail: 'info@acme.test',
      fromAddress: undefined,
      signatures: SIGNATURE ? [SIGNATURE] : [],
      setIsSending,
      onSent,
    }),
  );
  return { ...result.current, setIsSending, onSent };
}

const outgoing = (over: Partial<OutgoingReply> = {}): OutgoingReply => ({
  editorHtml: '<p>Yes</p>',
  target: TARGET,
  recipients: ['mirjam@bakker.test'],
  all: false,
  uploadFiles: () => Promise.resolve([]),
  followUp: 3,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reply.mockResolvedValue({ success: true, data: { messageId: 'msg_2' } });
});

describe('useSendReply', () => {
  it('sends a draft answer with the signature and the quoted mail', async () => {
    const { sendDraft, onSent } = setup();
    expect(await sendDraft('<p>Tuesday works.</p>', SIGNATURE, TARGET, ['mirjam@bakker.test'])).toBe(true);
    const [account, message, body] = mocks.reply.mock.calls[0];
    expect([account, message, body.replyAll]).toEqual(['macc_1', 'msg_1', false]);
    expect(body.htmlBody).toContain('Tuesday works.');
    expect(body.htmlBody).toContain('Kind regards, Eva');
    expect(body.htmlBody).toContain('Can you come on Tuesday?');
    expect(body.attachments).toBeUndefined();
    expect(onSent).toHaveBeenCalledWith(body.body, ['mirjam@bakker.test'], body.htmlBody);
  });

  it('is still sending while the reply box is cleared, so nothing goes out twice', async () => {
    const { sendReply, setIsSending } = setup();
    const cleared = vi.fn(async () => {
      expect(setIsSending).not.toHaveBeenCalledWith(false);
    });
    expect(await sendReply(outgoing({ onSent: cleared }))).toBe(true);
    expect(cleared).toHaveBeenCalledOnce();
    expect(setIsSending).toHaveBeenLastCalledWith(false);
    expect(mocks.followUp).toHaveBeenCalledWith('msg_2', 3);
  });

  it('sends nothing when the files could not be uploaded', async () => {
    const { sendReply, setIsSending } = setup();
    expect(await sendReply(outgoing({ uploadFiles: () => Promise.resolve(null) }))).toBe(false);
    expect(mocks.reply).not.toHaveBeenCalled();
    expect(setIsSending).toHaveBeenLastCalledWith(false);
  });

  it('says so when the server refuses it or cannot be reached, and shows nothing as sent', async () => {
    const { sendReply, onSent } = setup();
    mocks.reply.mockResolvedValueOnce({ success: false, errorCode: 'SENDING_LIMITED' });
    expect(await sendReply(outgoing())).toBe(false);
    expect(mocks.notify).toHaveBeenCalledOnce();
    mocks.reply.mockRejectedValueOnce(new Error('offline'));
    expect(await sendReply(outgoing())).toBe(false);
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(onSent).not.toHaveBeenCalled();
  });
});
