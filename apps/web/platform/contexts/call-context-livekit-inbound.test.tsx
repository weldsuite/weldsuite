/**
 * Answering a call that rang on a carrier number (LiveKit): the microphone is
 * checked before the call is claimed, the server's answer carries the room, the
 * browser joins it, a colleague who was faster is told so, and a failed join
 * never hangs the caller up.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ApiError } from '@weldsuite/api-client';

type Handler = (...args: unknown[]) => void;

class FakeRoom {
  handlers = new Map<string, Set<Handler>>();
  canPlaybackAudio = true;
  connect = vi.fn(async (url: string, token: string) => {
    order.push(`connect ${url} ${token}`);
  });
  disconnect = vi.fn(async () => {
    order.push('disconnect');
  });
  startAudio = vi.fn().mockResolvedValue(undefined);
  localParticipant = {
    setMicrophoneEnabled: vi.fn(async (enabled: boolean) => {
      order.push(`mic ${enabled}`);
    }),
    publishDtmf: vi.fn().mockResolvedValue(undefined),
    getTrackPublication: vi.fn(() => ({ track: { mediaStream: localStream } })),
  };

  constructor(readonly options: unknown) {
    rooms.push(this);
  }

  on(event: string, handler: Handler) {
    const set = this.handlers.get(event) ?? new Set<Handler>();
    set.add(handler);
    this.handlers.set(event, set);
    return this;
  }
}

const order: string[] = [];
const rooms: FakeRoom[] = [];
const localStream = { id: 'local' } as unknown as MediaStream;

vi.mock('livekit-client', () => ({
  Room: FakeRoom,
  RoomEvent: {
    TrackSubscribed: 'trackSubscribed',
    TrackUnsubscribed: 'trackUnsubscribed',
    AudioPlaybackStatusChanged: 'audioPlaybackChanged',
    ParticipantConnected: 'participantConnected',
    ParticipantDisconnected: 'participantDisconnected',
    ParticipantAttributesChanged: 'participantAttributesChanged',
    Disconnected: 'disconnected',
  },
  Track: { Kind: { Audio: 'audio' }, Source: { Microphone: 'microphone' } },
  ParticipantKind: { STANDARD: 0, SIP: 3 },
}));

const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/app-api-browser-client', () => ({ appApi: api }));

import { CallProvider, useCall, type LiveKitIncomingCall } from './call-context';

const MEDIA = { engine: 'livekit' as const, url: 'wss://lk.example', room: 'in_call_1', token: 'jwt-in' };
const INCOMING: LiveKitIncomingCall = {
  callId: 'call_1',
  fromNumber: '+31612345678',
  callerName: 'Ann Caller',
  customerName: 'Acme BV',
  conversationId: 'dconv_1',
  departmentId: null,
} as LiveKitIncomingCall;
const getUserMedia = vi.fn();

function wrapper({ children }: { children: ReactNode }) {
  return <CallProvider>{children}</CallProvider>;
}

async function answer(hook: ReturnType<typeof renderHook<ReturnType<typeof useCall>, unknown>>) {
  let outcome: { success: boolean; error?: string } | undefined;
  await act(async () => {
    outcome = await hook.result.current.acceptLiveKitIncomingCall(INCOMING);
  });
  return outcome;
}

const refused = (status: number, code: string) => new ApiError('No', status, { error: { code, message: 'No' } });

beforeEach(() => {
  rooms.length = 0;
  order.length = 0;
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  api.post.mockReset().mockImplementation(async (path: string) => {
    order.push(`post ${path}`);
    return path.endsWith('/answer') ? { data: { id: 'call_1', media: MEDIA } } : {};
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('answering a LiveKit call', () => {
  it('checks the microphone, claims the call, then joins the room with the token it was given', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    const outcome = await answer(hook);

    expect(outcome).toEqual({ success: true });
    expect(order).toEqual([
      'post /desk/phone/calls/call_1/answer',
      `connect ${MEDIA.url} ${MEDIA.token}`,
      'mic true',
    ]);
    expect(hook.result.current.callState).toMatchObject({
      id: 'call_1',
      status: 'connected',
      direction: 'inbound',
      toNumber: '+31612345678',
      contactName: 'Ann Caller',
    });
  });

  it('never claims the call when the microphone is denied', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const hook = renderHook(() => useCall(), { wrapper });
    const outcome = await answer(hook);

    expect(outcome).toEqual({ success: false, error: 'microphone_denied' });
    expect(api.post).not.toHaveBeenCalled();
    expect(rooms).toHaveLength(0);
    expect(hook.result.current.callState).toBeNull();
  });

  it('reports an unavailable microphone apart from a denied one', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('none'), { name: 'NotFoundError' }));
    const hook = renderHook(() => useCall(), { wrapper });
    expect(await answer(hook)).toEqual({ success: false, error: 'microphone_unavailable' });
  });

  it.each([
    [409, 'ALREADY_ANSWERED', 'answered_elsewhere'],
    [403, 'NOT_RINGING_FOR_YOU', 'not_ringing'],
    [500, 'INTERNAL', 'answer_failed'],
  ] as const)('maps %s %s to %s and joins nothing', async (status, code, error) => {
    api.post.mockRejectedValueOnce(refused(status, code));
    const hook = renderHook(() => useCall(), { wrapper });
    const outcome = await answer(hook);

    expect(outcome).toEqual({ success: false, error });
    expect(rooms).toHaveLength(0);
    expect(hook.result.current.callState).toBeNull();
  });

  it('shows the call as failed, without hanging the caller up, when the room cannot be joined', async () => {
    vi.useFakeTimers();
    const original = FakeRoom.prototype.on;
    vi.spyOn(FakeRoom.prototype, 'on').mockImplementation(function (this: FakeRoom, event: string, handler: Handler) {
      this.connect.mockRejectedValueOnce(new Error('signal failed'));
      return original.call(this, event, handler);
    });
    const hook = renderHook(() => useCall(), { wrapper });
    const outcome = await answer(hook);

    expect(outcome).toEqual({ success: false, error: 'answer_failed' });
    expect(api.post).not.toHaveBeenCalledWith('/calls/call_1/hangup');
    expect(hook.result.current.callState?.status).toBe('failed');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(hook.result.current.callState).toBeNull();
  });

  it('hangs up through the call API and leaves the room', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    await answer(hook);
    await act(async () => {
      await hook.result.current.endCall();
    });
    expect(api.post).toHaveBeenCalledWith('/calls/call_1/hangup');
    expect(rooms[0].disconnect).toHaveBeenCalled();
  });
});

describe('declining a LiveKit call', () => {
  it('tells the server, and does not touch a call in progress', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    act(() => hook.result.current.declineLiveKitIncomingCall('call_1'));
    expect(api.post).toHaveBeenCalledWith('/desk/phone/calls/call_1/decline', {});
    expect(hook.result.current.callState).toBeNull();
  });

  it('survives a failed decline request', async () => {
    api.post.mockRejectedValueOnce(new Error('offline'));
    const hook = renderHook(() => useCall(), { wrapper });
    await act(async () => {
      hook.result.current.declineLiveKitIncomingCall('call_1');
    });
    expect(hook.result.current.callState).toBeNull();
  });
});
