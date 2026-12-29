import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const state = vi.hoisted(() => ({
  draftAnswer: vi.fn(),
  removeDraftAnswer: vi.fn(),
  can: true,
  listener: null as ((event: { event: string; data: unknown }) => void) | null,
}));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ mailAi: { draftAnswer: state.draftAnswer, removeDraftAnswer: state.removeDraftAnswer } }),
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'user_1' }) }));
vi.mock('@/lib/edition', async (original) => ({
  ...(await original<typeof import('@/lib/edition')>()),
  isFeatureAvailable: () => true,
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissionsMaybe: () => ({ can: () => state.can }) }));
vi.mock('@weldsuite/realtime/react', () => {
  const client = {
    on: (_topic: string, listener: typeof state.listener) => {
      state.listener = listener;
      return () => undefined;
    },
  };
  return { useWorkspaceClientMaybe: () => client };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { DraftAnswer, draftAnswerHtml, hasGaps } from './draft-answer';

const answers = (body: string | null) =>
  Promise.resolve({ data: { draft: body === null ? null : { body } }, meta: { ai: { provider: 'mistral', region: 'eu' } } });

function open(props: Partial<Parameters<typeof DraftAnswer>[0]> = {}) {
  const onSend = vi.fn().mockResolvedValue(true);
  const onChange = vi.fn();
  renderWithProviders(
    <DraftAnswer
      messageId="msg_1"
      account={{ aiSettings: { draftAnswers: true } }}
      recipients={['mirjam@bakker.test']}
      hasSignature
      isSending={false}
      onSend={onSend}
      onChange={onChange}
      {...props}
    />,
  );
  return { onSend, onChange };
}

beforeEach(() => {
  state.draftAnswer.mockReset();
  state.removeDraftAnswer.mockReset().mockResolvedValue({});
  state.can = true;
});

describe('DraftAnswer', () => {
  it('sends the draft only when asked to, and then clears it', async () => {
    state.draftAnswer.mockReturnValue(answers('Hi Mirjam,\n\nThat works.'));
    const { onSend } = open();
    expect(await screen.findByText(/That works/)).toBeInTheDocument();
    expect(screen.getByText('Nothing is sent until you press Send.')).toBeInTheDocument();
    expect(screen.getByText('To mirjam@bakker.test')).toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenCalledWith('Hi Mirjam,\n\nThat works.');
    await waitFor(() => expect(state.removeDraftAnswer).toHaveBeenCalledWith('msg_1'));
  });

  it('keeps the draft when sending failed', async () => {
    state.draftAnswer.mockReturnValue(answers('That works.'));
    open({ onSend: vi.fn().mockResolvedValue(false) });
    await userEvent.click(await screen.findByRole('button', { name: 'Send' }));
    expect(state.removeDraftAnswer).not.toHaveBeenCalled();
    expect(screen.getByText('That works.')).toBeInTheDocument();
  });

  it('cannot be sent with a part left to fill in', async () => {
    state.draftAnswer.mockReturnValue(answers('See you on [date].'));
    const { onChange } = open();
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }));
    expect(onChange).toHaveBeenCalledWith('See you on [date].');
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });

  it('goes when removed', async () => {
    state.draftAnswer.mockReturnValue(answers('That works.'));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove draft' }));
    await waitFor(() => expect(screen.queryByText('That works.')).not.toBeInTheDocument());
  });

  it('appears when it is written while the mail is open', async () => {
    state.draftAnswer.mockReturnValue(answers(null));
    open();
    await waitFor(() => expect(state.draftAnswer).toHaveBeenCalledTimes(1));
    state.draftAnswer.mockReturnValue(answers('That works.'));
    state.listener?.({ event: 'mail:draft_answer', data: { messageId: 'msg_other' } });
    state.listener?.({ event: 'mail:draft_answer', data: { messageId: 'msg_1' } });
    expect(await screen.findByText('That works.')).toBeInTheDocument();
    expect(state.draftAnswer).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a mailbox that has it off', { account: { aiSettings: {} } }, true],
    ['a mailbox not known yet', { account: undefined }, true],
    ['a reply just sent', { messageId: 'optimistic-1' }, true],
    ['someone who may not send', {}, false],
  ])('asks for nothing for %s', (_name, props, can) => {
    state.can = can;
    open(props);
    expect(state.draftAnswer).not.toHaveBeenCalled();
  });
});

describe('the draft text', () => {
  it('is never markup in the reply box', () => {
    const html = draftAnswerHtml('Hi,\n\n<img src=x onerror="alert(1)">\nBye');
    expect(html).not.toContain('<img');
    expect(html).toContain('<p>Hi,</p>');
  });

  it.each([
    ['See you on [date].', true],
    ['Array [] is empty.', false],
    ['No gaps.', false],
  ])('knows what is left to fill in: %s', (body, gaps) => {
    expect(hasGaps(body)).toBe(gaps);
  });
});
