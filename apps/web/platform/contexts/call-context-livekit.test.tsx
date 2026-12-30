/**
 * An outbound call on LiveKit (the create-call response carries `media`): the
 * browser joins the room and publishes the microphone, the server is asked to
 * dial only after that, the SIP participant's `sip.callStatus` drives the call's
 * state, and hang-up, a dropped room and unmount all leave the room.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

type Handler = (...args: unknown[]) => void;

interface FakeParticipant {
  kind: number;
  identity: string;
  attributes: Record<string, string>;
}

const SIP_KIND = 3;
const order: string[] = [];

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

  emit(event: string, ...args: unknown[]) {
    for (const handler of [...(this.handlers.get(event) ?? [])]) handler(...args);
  }
}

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

import { runBeforeSignOut } from '@/lib/auth/before-sign-out';
import { CallProvider, useCall } from './call-context';

const MEDIA = { engine: 'livekit' as const, url: 'wss://lk.example', room: 'call_1', token: 'jwt-1' };
const getUserMedia = vi.fn();

function wrapper({ children }: { children: ReactNode }) {
  return <CallProvider>{children}</CallProvider>;
}

function sip(status?: string): FakeParticipant {
  return { kind: SIP_KIND, identity: 'sip-call_1', attributes: status ? { 'sip.callStatus': status } : {} };
}

async function place(hook: ReturnType<typeof renderHook<ReturnType<typeof useCall>, unknown>>) {
  let outcome: { success: boolean; error?: string } | undefined;
  await act(async () => {
    outcome = await hook.result.current.startCall({
      toNumber: '+31612345678',
      fromNumber: '+31200000000',
      callId: 'call_1',
      workspaceId: 'org_1',
      media: MEDIA,
    });
  });
  return outcome;
}

/** A call that was placed and whose phone party has answered. */
async function connected() {
  const hook = renderHook(() => useCall(), { wrapper });
  await place(hook);
  act(() => rooms[0].emit('participantConnected', sip('dialing')));
  act(() => rooms[0].emit('participantAttributesChanged', { 'sip.callStatus': 'active' }, sip('active')));
  return hook;
}

beforeEach(() => {
  rooms.length = 0;
  order.length = 0;
  getUserMedia.mockReset();
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  api.post.mockReset();
  api.post.mockImplementation(async (path: string) => {
    order.push(`post ${path}`);
    return {};
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('placing a call on LiveKit', () => {
  it('joins the room with the call token, publishes the microphone, and only then asks the server to dial', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    const outcome = await place(hook);

    expect(outcome).toEqual({ success: true });
    expect(order).toEqual([`connect ${MEDIA.url} ${MEDIA.token}`, 'mic true', 'post /calls/call_1/dial']);
    expect(hook.result.current.callState).toMatchObject({
      id: 'call_1',
      status: 'dialing',
      direction: 'outbound',
      toNumber: '+31612345678',
    });
    expect(hook.result.current.callStreams.local).toBe(localStream);
  });

  it('needs no Telnyx client: nothing is signed in', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    expect(hook.result.current.isVoipReady).toBe(false);
    expect((await place(hook))?.success).toBe(true);
  });

  it('refuses without the microphone, releases the call and never joins the room', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const hook = renderHook(() => useCall(), { wrapper });
    const outcome = await place(hook);

    expect(outcome?.success).toBe(false);
    expect(outcome?.error).toMatch(/microphone access denied/i);
    expect(rooms).toHaveLength(0);
    expect(api.post).toHaveBeenCalledWith('/calls/call_1/hangup');
    expect(hook.result.current.callState).toBeNull();
  });

  it('fails the call, and releases it, when the room cannot be joined', async () => {
    vi.useFakeTimers();
    const hook = renderHook(() => useCall(), { wrapper });
    // The room is created inside the call; make its connect fail.
    const original = FakeRoom.prototype.on;
    vi.spyOn(FakeRoom.prototype, 'on').mockImplementation(function (this: FakeRoom, event: string, handler: Handler) {
      this.connect.mockRejectedValueOnce(new Error('signal failed'));
      return original.call(this, event, handler);
    });
    const outcome = await place(hook);

    expect(outcome?.success).toBe(false);
    expect(api.post).not.toHaveBeenCalledWith('/calls/call_1/dial');
    expect(api.post).toHaveBeenCalledWith('/calls/call_1/hangup');
    expect(hook.result.current.callState?.status).toBe('failed');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(hook.result.current.callState).toBeNull();
  });

  it('fails the call and leaves the room when the carrier refuses the dial (502)', async () => {
    api.post.mockImplementation(async (path: string) => {
      if (path.endsWith('/dial')) throw Object.assign(new Error('Bad gateway'), { status: 502 });
      return {};
    });
    const hook = renderHook(() => useCall(), { wrapper });
    const outcome = await place(hook);

    expect(outcome?.success).toBe(false);
    expect(hook.result.current.callState?.status).toBe('failed');
    expect(api.post).toHaveBeenCalledWith('/calls/call_1/hangup');
    expect(rooms[0].disconnect).toHaveBeenCalled();
  });

  it('keeps the call when the number was already dialed (409)', async () => {
    api.post.mockImplementation(async (path: string) => {
      if (path.endsWith('/dial')) throw Object.assign(new Error('Conflict'), { status: 409 });
      return {};
    });
    const hook = renderHook(() => useCall(), { wrapper });
    const outcome = await place(hook);

    expect(outcome?.success).toBe(true);
    expect(hook.result.current.callState?.status).toBe('dialing');
    expect(rooms[0].disconnect).not.toHaveBeenCalled();
  });
});

describe('following the phone party', () => {
  it('maps the SIP participant status to the call state', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    await place(hook);

    act(() => rooms[0].emit('participantConnected', sip('dialing')));
    expect(hook.result.current.callState?.status).toBe('ringing');

    act(() => rooms[0].emit('participantAttributesChanged', { 'sip.callStatus': 'active' }, sip('active')));
    expect(hook.result.current.callState?.status).toBe('connected');
    expect(hook.result.current.callState?.connectedAt).toBeInstanceOf(Date);

    // A late "ringing" does not take a connected call back.
    act(() => rooms[0].emit('participantAttributesChanged', { 'sip.callStatus': 'ringing' }, sip('ringing')));
    expect(hook.result.current.callState?.status).toBe('connected');
  });

  it('ignores participants that are not the phone leg', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    await place(hook);
    act(() =>
      rooms[0].emit('participantAttributesChanged', { 'sip.callStatus': 'active' }, { kind: 0, identity: 'user', attributes: { 'sip.callStatus': 'active' } }),
    );
    expect(hook.result.current.callState?.status).toBe('dialing');
  });

  it('plays the phone party through the shared audio element and exposes it for the meters', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    await place(hook);
    const audio = document.getElementById('telnyx-remote-audio') as HTMLAudioElement;
    const remote = { id: 'remote' } as unknown as MediaStream;
    const track = { kind: 'audio', mediaStream: remote, attach: vi.fn(), detach: vi.fn() };

    act(() => rooms[0].emit('trackSubscribed', track, {}, sip('active')));
    expect(track.attach).toHaveBeenCalledWith(audio);
    expect(hook.result.current.callStreams).toEqual({ local: localStream, remote });

    act(() => rooms[0].emit('trackUnsubscribed', track, {}, sip('active')));
    expect(track.detach).toHaveBeenCalledWith(audio);
    expect(hook.result.current.callStreams.remote).toBeNull();
  });

  it('leaves the call worker\'s audio alone, so the caller stays audible when it leaves', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    await place(hook);
    const worker: FakeParticipant = { kind: 0, identity: 'worker-call_1', attributes: {} };
    const greeting = { kind: 'audio', mediaStream: null, attach: vi.fn(), detach: vi.fn() };
    const remote = { id: 'remote' } as unknown as MediaStream;
    const caller = { kind: 'audio', mediaStream: remote, attach: vi.fn(), detach: vi.fn() };

    act(() => rooms[0].emit('trackSubscribed', caller, {}, sip('active')));
    act(() => rooms[0].emit('trackSubscribed', greeting, {}, worker));
    act(() => rooms[0].emit('trackUnsubscribed', greeting, {}, worker));
    expect(greeting.attach).not.toHaveBeenCalled();
    expect(greeting.detach).not.toHaveBeenCalled();
    expect(hook.result.current.callStreams.remote).toBe(remote);
  });

  it('starts the audio when the browser held it back', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    await place(hook);
    rooms[0].canPlaybackAudio = false;
    act(() => rooms[0].emit('audioPlaybackChanged'));
    expect(rooms[0].startAudio).toHaveBeenCalled();
  });

  it('ends the call when the phone party hangs up, and clears it after a moment', async () => {
    vi.useFakeTimers();
    const hook = await connected();
    act(() => rooms[0].emit('participantAttributesChanged', { 'sip.callStatus': 'hangup' }, sip('hangup')));
    expect(hook.result.current.callState?.status).toBe('ended');
    expect(hook.result.current.callStreams).toEqual({ local: null, remote: null });
    expect(rooms[0].disconnect).toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(hook.result.current.callState).toBeNull();
  });

  it('ends the call when the server deletes the room', async () => {
    const hook = await connected();
    act(() => rooms[0].emit('disconnected'));
    expect(hook.result.current.callState?.status).toBe('ended');
  });
});

describe('controls', () => {
  it('mutes through the microphone track, never the server', async () => {
    const hook = await connected();
    await act(async () => hook.result.current.toggleMute());
    expect(rooms[0].localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(hook.result.current.callState?.isMuted).toBe(true);
    await act(async () => hook.result.current.toggleMute());
    expect(rooms[0].localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
    expect(hook.result.current.callState?.isMuted).toBe(false);
  });

  it('holds locally: microphone off and the phone party silenced on this device, and resumes both', async () => {
    const hook = await connected();
    const audio = document.getElementById('telnyx-remote-audio') as HTMLAudioElement;

    await act(async () => hook.result.current.toggleHold());
    expect(rooms[0].localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(audio.muted).toBe(true);
    expect(hook.result.current.callState?.isOnHold).toBe(true);

    await act(async () => hook.result.current.toggleHold());
    expect(rooms[0].localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
    expect(audio.muted).toBe(false);
    expect(hook.result.current.callState?.isOnHold).toBe(false);
  });

  it('keeps a muted call muted when it is resumed from hold', async () => {
    const hook = await connected();
    await act(async () => hook.result.current.toggleMute());
    await act(async () => hook.result.current.toggleHold());
    await act(async () => hook.result.current.toggleHold());
    expect(rooms[0].localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
  });

  it('sends keypad digits as RFC 4733 events, in order', async () => {
    const hook = await connected();
    await act(async () => {
      hook.result.current.sendDigits('5*#0');
    });
    expect(rooms[0].localParticipant.publishDtmf.mock.calls).toEqual([[5, '5'], [10, '*'], [11, '#'], [0, '0']]);
  });

  it('hangs up through the server, then leaves the room', async () => {
    vi.useFakeTimers();
    const hook = await connected();
    order.length = 0;
    await act(async () => {
      hook.result.current.endCall();
    });
    expect(order).toEqual(['post /calls/call_1/hangup', 'disconnect']);
    expect(hook.result.current.callState?.status).toBe('ended');
  });

  it('has hung up through the server, and left the room, before the tab signs out', async () => {
    vi.useFakeTimers();
    const hook = await connected();
    order.length = 0;
    await act(() => runBeforeSignOut());
    expect(order).toEqual(['post /calls/call_1/hangup', 'disconnect']);
    expect(hook.result.current.callState?.status).toBe('ended');
  });

  it('sends nothing when the tab signs out without a call', async () => {
    renderHook(() => useCall(), { wrapper });
    await act(() => runBeforeSignOut());
    expect(api.post).not.toHaveBeenCalled();
  });

  it('leaves the room, and releases the call, when the provider unmounts mid-call', async () => {
    const hook = await connected();
    order.length = 0;
    await act(async () => {
      hook.unmount();
    });
    expect(order).toEqual(['post /calls/call_1/hangup', 'disconnect']);
  });

  it('leaves the room when the page is hidden or closed', async () => {
    await connected();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(rooms[0].disconnect).toHaveBeenCalled();
  });

  it('stays in the call on beforeunload, which a mailto: or tel: link click fires while the page stays', async () => {
    await connected();
    // LiveKit's own page-leave disconnect listens to beforeunload too.
    expect(rooms[0].options).toMatchObject({ disconnectOnPageLeave: false });
    act(() => {
      window.dispatchEvent(new Event('beforeunload'));
    });
    expect(rooms[0].disconnect).not.toHaveBeenCalled();
  });

  it('puts the audio element back to normal after a call that ended on hold', async () => {
    vi.useFakeTimers();
    const hook = await connected();
    const audio = document.getElementById('telnyx-remote-audio') as HTMLAudioElement;
    await act(async () => hook.result.current.toggleHold());
    expect(audio.muted).toBe(true);
    await act(async () => {
      hook.result.current.endCall();
    });
    expect(audio.muted).toBe(false);
  });
});

describe('a call that is ended while it is still being set up', () => {
  it('hangs up and leaves the room as soon as it is joined, without dialing', async () => {
    const hook = renderHook(() => useCall(), { wrapper });
    let releaseConnect: () => void = () => undefined;
    const original = FakeRoom.prototype.on;
    vi.spyOn(FakeRoom.prototype, 'on').mockImplementation(function (this: FakeRoom, event: string, handler: Handler) {
      this.connect.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseConnect = resolve; }));
      return original.call(this, event, handler);
    });

    let outcome: { success: boolean } | undefined;
    let pending: Promise<void> = Promise.resolve();
    await act(async () => {
      pending = hook.result.current
        .startCall({ toNumber: '+31612345678', fromNumber: '+31200000000', callId: 'call_1', media: MEDIA })
        .then((result) => {
          outcome = result;
        });
      await Promise.resolve();
    });
    // Still joining: the person hangs up.
    await vi.waitFor(() => expect(rooms).toHaveLength(1));
    act(() => hook.result.current.endCall());
    await act(async () => {
      releaseConnect();
      await pending;
    });

    expect(outcome).toEqual({ success: true });
    expect(api.post).toHaveBeenCalledWith('/calls/call_1/hangup');
    expect(api.post).not.toHaveBeenCalledWith('/calls/call_1/dial');
    expect(rooms[0].disconnect).toHaveBeenCalled();
  });
});
