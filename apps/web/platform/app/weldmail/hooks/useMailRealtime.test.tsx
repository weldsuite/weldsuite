import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { toast } from 'sonner';
import { useMailRealtime } from './useMailRealtime';

let handler: (event: { event: string; data: unknown }) => void;

vi.mock('sonner', () => ({ toast: { info: vi.fn() } }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'u1' }) }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@weldsuite/realtime/topics', () => ({ topics: { mail: (id: string) => `mail.${id}` } }));
vi.mock('@weldsuite/realtime/react', () => {
  const client = {
    on: (_topic: string, fn: typeof handler) => {
      handler = fn;
      return () => {};
    },
  };
  return {
    useWorkspaceClientMaybe: () => client,
    useRealtimeConnection: () => ({ state: 'connected', isConnected: true }),
  };
});

const email = { accountId: 'a1', messageId: 'm1', subject: 'Hi', from: { email: 'x@y.test' } };

describe('useMailRealtime', () => {
  beforeEach(() => vi.clearAllMocks());

  it('refreshes but stays quiet for mail in a muted thread', () => {
    const onNewEmail = vi.fn();
    renderHook(() => useMailRealtime({ onNewEmail }));

    act(() => handler({ event: 'mail:new', data: { ...email, isMuted: true } }));
    expect(onNewEmail).toHaveBeenCalledTimes(1);
    expect(toast.info).not.toHaveBeenCalled();

    act(() => handler({ event: 'mail:new', data: email }));
    expect(toast.info).toHaveBeenCalledTimes(1);
  });
});
