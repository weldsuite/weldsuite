/**
 * `usePlaceCall`: the call row is created with `deskConversationId` for a
 * WeldDesk conversation, and the call runs in the room the server answered.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/auth', () => ({ useOrganization: () => ({ organization: { id: 'org_1' } }) }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const call = vi.hoisted(() => ({ startCall: vi.fn() }));
vi.mock('@/contexts/call-context', () => ({ useCall: () => call }));

const client = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => client }),
}));

import { usePlaceCall } from './call-dialing';

const dialParams = { toNumber: '+31612345678', fromNumber: '+31200000000', enableRecording: true };
const media = { engine: 'livekit', url: 'wss://lk.example', room: 'call_1', token: 'jwt' };

beforeEach(() => {
  call.startCall.mockReset();
  call.startCall.mockResolvedValue({ success: true });
  toast.error.mockReset();
  client.post.mockReset();
  client.post.mockResolvedValue({ data: { id: 'call_1', media } });
});

describe('usePlaceCall', () => {
  it('creates the call row on the desk conversation, then dials', async () => {
    const { result } = renderHook(() => usePlaceCall());
    await act(async () => {
      await result.current.dial({ ...dialParams, deskConversationId: 'dconv_1' });
    });
    expect(client.post).toHaveBeenCalledWith(
      '/calls',
      expect.objectContaining({ direction: 'outbound', toNumber: '+31612345678', deskConversationId: 'dconv_1' }),
    );
    expect(call.startCall).toHaveBeenCalledWith(expect.objectContaining({ callId: 'call_1', toNumber: '+31612345678' }));
  });

  it('leaves the carrier to the server: the create request names no provider', async () => {
    const { result } = renderHook(() => usePlaceCall());
    await act(async () => {
      await result.current.dial(dialParams);
    });
    const body = client.post.mock.calls[0][1] as Record<string, unknown>;
    expect('provider' in body).toBe(false);
  });

  it('hands the room of the create response to the call', async () => {
    const { result } = renderHook(() => usePlaceCall());
    await act(async () => {
      await result.current.dial(dialParams);
    });
    expect(call.startCall).toHaveBeenCalledWith(expect.objectContaining({ callId: 'call_1', media }));
  });

  it('shows a call as the server recorded it', async () => {
    const { result } = renderHook(() => usePlaceCall());
    await act(async () => {
      await result.current.dial(dialParams);
    });
    // No word from the server: not recorded.
    expect(call.startCall).toHaveBeenLastCalledWith(expect.objectContaining({ isRecording: false }));

    client.post.mockResolvedValue({ data: { id: 'call_1', media, isRecorded: true } });
    await act(async () => {
      await result.current.dial(dialParams);
    });
    expect(call.startCall).toHaveBeenLastCalledWith(expect.objectContaining({ isRecording: true }));

    client.post.mockResolvedValue({ data: { id: 'call_1', media, isRecorded: false } });
    await act(async () => {
      await result.current.dial(dialParams);
    });
    expect(call.startCall).toHaveBeenLastCalledWith(expect.objectContaining({ isRecording: false }));
  });

  it('starts no call when the answer has no room', async () => {
    client.post.mockResolvedValue({ data: { id: 'call_1' } });
    const { result } = renderHook(() => usePlaceCall());
    await act(async () => {
      await result.current.dial(dialParams);
    });
    expect(call.startCall).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('sweep.weldcrm.globalCallPanel.failedToCreateCallRecord');
  });

  it('says why a destination is refused and when calling is not set up for the number', async () => {
    const { result } = renderHook(() => usePlaceCall());
    client.post.mockRejectedValueOnce(Object.assign(new Error('Unprocessable'), { status: 422 }));
    await act(async () => {
      await result.current.dial(dialParams);
    });
    expect(toast.error).toHaveBeenLastCalledWith('sweep.weldcrm.globalCallPanel.destinationNotAllowed');
    client.post.mockRejectedValueOnce(Object.assign(new Error('Unavailable'), { status: 503 }));
    await act(async () => {
      await result.current.dial(dialParams);
    });
    expect(toast.error).toHaveBeenLastCalledWith('sweep.weldcrm.globalCallPanel.telephonyNotConfigured');
    expect(call.startCall).not.toHaveBeenCalled();
  });

  it('leaves the field out for a call that is not about a conversation', async () => {
    const { result } = renderHook(() => usePlaceCall());
    await act(async () => {
      await result.current.dial(dialParams);
    });
    const body = client.post.mock.calls[0][1] as Record<string, unknown>;
    expect('deskConversationId' in body).toBe(false);
  });

  it('does not dial when the call row cannot be created', async () => {
    client.post.mockRejectedValue(new Error('Insufficient credits'));
    const { result } = renderHook(() => usePlaceCall());
    await act(async () => {
      await result.current.dial({ ...dialParams, deskConversationId: 'dconv_1' });
    });
    expect(call.startCall).not.toHaveBeenCalled();
  });

});
