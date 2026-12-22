import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { toast } from 'sonner';
import { MutedBadge } from '../components/muted-badge';
import { useMuteToggle } from './use-mute-toggle';

const mutate = vi.fn();
const addLabel = vi.fn();
const removeLabel = vi.fn();

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en }) }));
vi.mock('@/hooks/queries/use-mail-queries', () => ({ useUpdateThreadLabels: () => ({ mutate }) }));
vi.mock('../lib/api-client', () => ({
  mailApi: {
    messages: {
      addLabel: (...args: unknown[]) => addLabel(...args),
      removeLabel: (...args: unknown[]) => removeLabel(...args),
    },
  },
}));

const L = en.mail.messageList;

describe('useMuteToggle', () => {
  beforeEach(() => vi.clearAllMocks());

  it('mutes the whole thread and confirms it', () => {
    const { result } = renderHook(() =>
      useMuteToggle({ accountId: 'a1', messageId: 'm1', threadId: 't1', serverMuted: false }),
    );
    expect(result.current.menuLabel).toBe(L.mute);

    act(() => result.current.toggleMute());
    expect(result.current.isMuted).toBe(true);
    expect(result.current.menuLabel).toBe(L.unmute);
    expect(mutate.mock.calls[0][0]).toEqual({ accountId: 'a1', threadId: 't1', labelName: 'muted', action: 'add' });

    act(() => mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith(L.conversationMuted);
  });

  it('goes back when the thread could not be changed', () => {
    const { result } = renderHook(() =>
      useMuteToggle({ accountId: 'a1', messageId: 'm1', threadId: 't1', serverMuted: true }),
    );
    act(() => result.current.toggleMute());
    expect(mutate.mock.calls[0][0].action).toBe('remove');

    act(() => mutate.mock.calls[0][1].onError());
    expect(result.current.isMuted).toBe(true);
    expect(toast.error).toHaveBeenCalledWith(L.failedToMute);
  });

  it('labels a message that has no thread', async () => {
    addLabel.mockResolvedValue({ success: true });
    removeLabel.mockResolvedValue({ success: false });
    const { result } = renderHook(() => useMuteToggle({ accountId: 'a1', messageId: 'm1', serverMuted: false }));

    await act(async () => result.current.toggleMute());
    expect(addLabel).toHaveBeenCalledWith('a1', 'm1', 'muted');
    expect(toast.success).toHaveBeenCalledWith(L.conversationMuted);

    await act(async () => result.current.toggleMute());
    expect(removeLabel).toHaveBeenCalledWith('a1', 'm1', 'muted');
    expect(toast.error).toHaveBeenCalledWith(L.failedToMute);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('offers to unmute from the badge', () => {
    const onUnmute = vi.fn();
    render(<MutedBadge onUnmute={onUnmute} />);
    fireEvent.click(screen.getByRole('button', { name: L.unmute }));
    expect(onUnmute).toHaveBeenCalled();
  });
});
