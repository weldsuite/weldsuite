/**
 * WeldChat call context: what a RealtimeKit `roomLeft` does to the call.
 *
 * The SDK emits `roomLeft { state: 'disconnected' }` on a dropped connection
 * and then reconnects by itself. Treating that as a leave threw people out of
 * the call on a short network drop, and their /leave could end it for everyone.
 *
 * Also: a user is in at most one call, so an incoming call rings while busy
 * without touching the live one, and accepting it (or starting / joining
 * another) asks to switch through the active-call coordinator.
 */

import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Handler = (payload?: Record<string, unknown>) => void;

const rtk = vi.hoisted(() => ({
  handlers: new Map<string, (payload?: Record<string, unknown>) => void>(),
  /** What happened, in order: RealtimeKit leaves and backend calls. */
  log: [] as string[],
  self: {
    audioEnabled: true,
    videoEnabled: true,
  },
  /** What `meeting.join()` does; reset to an instant join before each test. */
  join: async (): Promise<void> => undefined,
}));

const api = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
}));

const toast = vi.hoisted(() => ({
  loading: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  dismiss: vi.fn(),
}));

/** Realtime topic subscriptions made through `useTopic`. */
const realtime = vi.hoisted(() => ({
  subscribers: new Set<{ topic: string; handler: (event: unknown) => void }>(),
}));

const sounds = vi.hoisted(() => ({
  playCallJoinSound: vi.fn(),
  playCallLeaveSound: vi.fn(),
  playPhoneRingSound: vi.fn(),
  playMuteSound: vi.fn(),
  playUnmuteSound: vi.fn(),
  playCameraToggleSound: vi.fn(),
  playScreenShareSound: vi.fn(),
  playHandRaiseSound: vi.fn(),
  playHandLowerSound: vi.fn(),
}));

vi.mock('@cloudflare/realtimekit', () => ({
  default: {
    init: vi.fn(async () => ({
      self: {
        // The ids the server may have stored for this connection.
        id: 'peer_me',
        userId: 'rtk_user_me',
        get audioEnabled() {
          return rtk.self.audioEnabled;
        },
        get videoEnabled() {
          return rtk.self.videoEnabled;
        },
        on: (event: string, handler: Handler) => {
          rtk.handlers.set(event, handler);
        },
        off: vi.fn(),
        enableAudio: vi.fn(async () => {
          rtk.self.audioEnabled = true;
        }),
        disableAudio: vi.fn(async () => {
          rtk.self.audioEnabled = false;
        }),
        enableVideo: vi.fn(async () => {
          rtk.self.videoEnabled = true;
        }),
        disableVideo: vi.fn(async () => {
          rtk.self.videoEnabled = false;
        }),
        disableScreenShare: vi.fn(async () => undefined),
      },
      join: vi.fn(() => rtk.join()),
      // Like the SDK: leaving emits roomLeft { state: 'left' }.
      leave: vi.fn(async () => {
        rtk.log.push('rtk:leave');
        rtk.handlers.get('roomLeft')?.({ state: 'left' });
      }),
    })),
  },
}));

/** Which provider the deployment's runtime config names (none = Global's RealtimeKit). */
const video = vi.hoisted(() => ({
  target: { provider: 'realtimekit' } as { provider: 'realtimekit' } | { provider: 'livekit'; url: string },
  /** What `initLiveKitMeeting` returns: a client with the same surface as RealtimeKit's. */
  init: vi.fn(),
}));

vi.mock('@/lib/video-provider', () => ({
  isLiveKit: () => video.target.provider === 'livekit',
  videoJoin: () => video.target,
}));
vi.mock('@weldsuite/weldmeet-ui/providers/livekit', () => ({
  initLiveKitMeeting: (options: unknown) => video.init(options),
}));

vi.mock('@weldsuite/df3-noise-suppression', () => ({
  createNoiseSuppressor: () => ({ dispose: async () => undefined, warm: () => undefined, setBypass: () => undefined }),
  installGetUserMediaPatch: () => () => undefined,
  deepFilterSupported: () => false,
  loadDeepFilterModule: async () => ({}),
}));
vi.mock('@weldsuite/df3-noise-suppression/rnnoise-worker?worker&url', () => ({ default: 'rnnoise-worker.js' }));
vi.mock('@weldsuite/df3-noise-suppression/deepfilter-worker?worker&url', () => ({ default: 'deepfilter-worker.js' }));
vi.mock('@weldsuite/df3-noise-suppression/deepfilter.wasm?url', () => ({ default: 'deepfilter.wasm' }));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => api }),
}));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ getToken: async () => 'jwt_test' }),
  useUser: () => ({ user: { id: 'user_me' } }),
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/i18n', () => ({
  getTranslations: () => ({
    calling: {
      reconnecting: 'Connection lost. Reconnecting…',
      reconnected: 'You are back in the call',
      connectionLost: "Couldn't reconnect to the call. Call again to continue.",
      joinFailed: "Couldn't join the call. It may have ended already.",
      startFailed: "Couldn't start the call. Please try again.",
      supersededByOtherCall: 'You left this call because you joined another call or meeting.',
    },
    switchCallDialog: {
      currentCall: 'your current call',
      newCall: 'the new call',
      callInChannel: 'the call in {name}',
      callWithPerson: 'the call with {name}',
      callFromPerson: 'the call from {name}',
      currentMeeting: 'your current meeting',
      newMeeting: 'a new meeting',
      meetingNamed: 'the meeting "{title}"',
    },
  }),
}));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useChannel: () => ({ data: undefined }),
  weldchatKeys: {
    activeCall: (channelId: string) => ['weldchat', 'active-call', channelId],
    channelDetail: (channelId: string) => ['weldchat', 'channels', channelId],
    members: (channelId: string) => ['weldchat', 'members', channelId],
  },
}));
vi.mock('@/lib/utils/notification-sound', () => sounds);
vi.mock('@/hooks/use-virtual-background', () => ({
  useVirtualBackground: () => ({
    backgroundType: 'none',
    backgroundValue: null,
    isLoading: false,
    applyBlur: vi.fn(),
    applyImage: vi.fn(),
    removeBackground: vi.fn(),
  }),
}));
vi.mock('@weldsuite/realtime/client', () => ({
  RoomClient: class {
    on() {
      return () => undefined;
    }
    connect() {
      return Promise.resolve();
    }
    disconnect() {}
    sendHandRaise() {}
    sendHandLower() {}
  },
}));
vi.mock('@weldsuite/realtime/react', async () => {
  const React = await import('react');
  return {
    useTopic: (topic: string, handler: (event: unknown) => void) => {
      const latest = React.useRef(handler);
      latest.current = handler;
      React.useEffect(() => {
        const subscriber = { topic, handler: (event: unknown) => latest.current(event) };
        realtime.subscribers.add(subscriber);
        return () => {
          realtime.subscribers.delete(subscriber);
        };
      }, [topic]);
    },
  };
});
vi.mock('@/contexts/presence-context', () => ({ usePresenceMaybe: () => null }));
vi.mock('@/lib/api/public-env', () => ({
  apiUrl: (path: string) => `https://api.test${path}`,
  getRealtimeWsOrigin: () => 'wss://realtime.test',
}));

import { ApiError } from '@weldsuite/api-client';
import { RECONNECT_TOAST_DELAY_MS, REJOIN_DELAYS_MS, RING_REPEAT_MS, WeldChatCallProvider, useWeldChatCall } from './weldchat-call-context';
import { ActiveCallProvider, useCallSwitchDialog, useRegisterActiveCall } from './active-call-context';

const RECONNECT_TOAST = 'weldchat-reconnecting';

let call: ReturnType<typeof useWeldChatCall>;
function Probe() {
  call = useWeldChatCall();
  return null;
}

const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}'));

/** Fire an event the SDK emits on `meeting.self`. */
function emit(event: string, payload?: Record<string, unknown>) {
  const handler = rtk.handlers.get(event);
  if (!handler) throw new Error(`no ${event} handler registered`);
  act(() => handler(payload));
}

/** The keepalive /leave the context fires when the room is left under it. */
const leaveBeacons = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/chat-calls/call_1/leave'));

/** What that /leave said about the connection leaving. */
const beaconBody = (index = 0): unknown => JSON.parse(String(leaveBeacons()[index]?.[1]?.body));

/** Publish an event on the user's personal topic, as the realtime worker would. */
function publish(event: string, data: Record<string, unknown>) {
  const topic = 'chat.user.user_me';
  act(() => {
    for (const subscriber of realtime.subscribers) {
      if (subscriber.topic === topic) subscriber.handler({ topic, event, data, ts: 0, userId: 'user_me' });
    }
  });
}

const incomingCall = (callId: string) => ({
  callId,
  channelId: 'ch_2',
  callType: 'voice' as const,
  callerName: 'Alice',
});

let switchDialog: ReturnType<typeof useCallSwitchDialog>;
function DialogProbe() {
  switchDialog = useCallSwitchDialog();
  return null;
}

/** A live WeldMeet meeting, as the meet provider registers it. */
function FakeMeeting({ leave }: Readonly<{ leave: () => Promise<void> }>) {
  useRegisterActiveCall('meet', { id: 'mtg_1', label: 'the meeting "Standup"', leave });
  return null;
}

interface MountOptions {
  /** Mount under the active-call coordinator (the app shell does). */
  coordinator?: boolean;
  /** A WeldMeet meeting that is live, with the leave the meet provider would register. */
  meetingLeave?: () => Promise<void>;
  /** The query cache to mount with (a fresh one when left out). */
  queryClient?: QueryClient;
}

/** Mount the provider alone, or under the coordinator like the app shell does. */
function mountChat({ coordinator = false, meetingLeave, queryClient = new QueryClient() }: MountOptions = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      {coordinator ? (
        <ActiveCallProvider>
          <DialogProbe />
          {meetingLeave ? <FakeMeeting leave={meetingLeave} /> : null}
          <WeldChatCallProvider>{children}</WeldChatCallProvider>
        </ActiveCallProvider>
      ) : (
        <WeldChatCallProvider>{children}</WeldChatCallProvider>
      )}
    </QueryClientProvider>
  );
  render(<Probe />, { wrapper });
}

/** Mount the provider and get into a connected call (`call_1` in `ch_1`). */
async function startConnectedCall(options: MountOptions = {}) {
  mountChat(options);
  await act(async () => {
    await call.startCall('ch_1', 'video');
  });
  emit('roomJoined', {});
  await waitFor(() => expect(call.status).toBe('connected'));
  // Let the token refresh land, so a leave beacon would be able to go out.
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  video.target = { provider: 'realtimekit' };
  realtime.subscribers.clear();
  rtk.handlers.clear();
  rtk.log.length = 0;
  rtk.self.audioEnabled = true;
  rtk.self.videoEnabled = true;
  rtk.join = async () => undefined;
  vi.clearAllMocks();
  api.post.mockImplementation(async (path: string) => {
    rtk.log.push(`api:${path}`);
    return { data: { callId: 'call_1', authToken: 'tok_1', participants: [], callType: 'video' } };
  });
  api.get.mockImplementation(async (path: string) => ({
    data: { id: path.split('/').pop(), channelId: 'ch_2', callType: 'voice' },
  }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WeldChatCallProvider · a dropped connection', () => {
  // Real timers until connected (the mount relies on waitFor), fake ones after.
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Let the toast delay run out. */
  function waitOutToastDelay() {
    act(() => {
      vi.advanceTimersByTime(RECONNECT_TOAST_DELAY_MS);
    });
  }

  it('keeps the call on roomLeft "disconnected", and says "reconnecting" once the drop lasts', async () => {
    await startConnectedCall();
    vi.useFakeTimers();

    emit('roomLeft', { state: 'disconnected' });

    expect(call.status).toBe('connected');
    expect(call.callId).toBe('call_1');
    expect(call.meeting).not.toBeNull();
    expect(leaveBeacons()).toHaveLength(0);
    expect(api.post).not.toHaveBeenCalledWith('/chat-calls/call_1/leave', expect.anything());
    expect(toast.loading).not.toHaveBeenCalled();

    waitOutToastDelay();

    expect(toast.loading).toHaveBeenCalledWith(
      'Connection lost. Reconnecting…',
      expect.objectContaining({ id: RECONNECT_TOAST }),
    );
  });

  it('shows nothing for a blip the SDK is back from before the delay', async () => {
    await startConnectedCall();
    vi.useFakeTimers();
    emit('roomLeft', { state: 'disconnected' });

    emit('roomJoined', { reconnected: true });
    waitOutToastDelay();

    expect(call.status).toBe('connected');
    expect(toast.loading).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(sounds.playCallJoinSound).toHaveBeenCalledTimes(1);
  });

  it('replaces "reconnecting" when the SDK is back from a longer drop, without a second join chime', async () => {
    await startConnectedCall();
    vi.useFakeTimers();
    emit('roomLeft', { state: 'disconnected' });
    waitOutToastDelay();

    emit('roomJoined', { reconnected: true });

    expect(call.status).toBe('connected');
    expect(toast.success).toHaveBeenCalledWith(
      'You are back in the call',
      expect.objectContaining({ id: RECONNECT_TOAST }),
    );
    expect(sounds.playCallJoinSound).toHaveBeenCalledTimes(1);
  });

  /** Let the rejoin's waits run out and its async steps settle. */
  async function runRejoin(ms = 0) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  const totalRejoinWait = REJOIN_DELAYS_MS.reduce((sum, delay) => sum + delay, 0);

  it('rejoins the call with a new client when the SDK gives up ("failed")', async () => {
    await startConnectedCall();
    const { default: RTK } = await import('@cloudflare/realtimekit');
    vi.useFakeTimers();
    emit('roomLeft', { state: 'disconnected' });

    emit('roomLeft', { state: 'failed' });
    // Still in the call: "reconnecting" right away, no leave anywhere.
    expect(call.status).toBe('connected');
    expect(call.callId).toBe('call_1');
    expect(toast.loading).toHaveBeenCalledWith(
      'Connection lost. Reconnecting…',
      expect.objectContaining({ id: RECONNECT_TOAST }),
    );
    await runRejoin();

    // A second client, with the token the call already had: no new participant.
    expect(RTK.init).toHaveBeenCalledTimes(2);
    expect(RTK.init).toHaveBeenLastCalledWith(expect.objectContaining({ authToken: 'tok_1' }));
    expect(api.post).not.toHaveBeenCalledWith('/chat-calls/call_1/join', expect.anything());
    emit('roomJoined', {});

    expect(call.status).toBe('connected');
    expect(call.callId).toBe('call_1');
    expect(toast.success).toHaveBeenCalledWith(
      'You are back in the call',
      expect.objectContaining({ id: RECONNECT_TOAST }),
    );
    expect(sounds.playCallJoinSound).toHaveBeenCalledTimes(1);
    expect(leaveBeacons()).toHaveLength(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('rejoins as a fresh participant when the old token does not get back in', async () => {
    await startConnectedCall();
    const { default: RTK } = await import('@cloudflare/realtimekit');
    vi.useFakeTimers();
    let joins = 0;
    rtk.join = async () => {
      joins += 1;
      if (joins === 1) throw new Error('Could not connect to media server');
    };
    api.post.mockImplementation(async (path: string) => ({
      data: { callId: 'call_1', authToken: path === '/chat-calls/call_1/join' ? 'tok_fresh' : 'tok_1', callType: 'video' },
    }));

    emit('roomLeft', { state: 'failed' });
    await runRejoin(REJOIN_DELAYS_MS[1]);

    expect(api.post).toHaveBeenCalledWith('/chat-calls/call_1/join', {});
    expect(RTK.init).toHaveBeenLastCalledWith(expect.objectContaining({ authToken: 'tok_fresh' }));
    emit('roomJoined', {});
    expect(call.status).toBe('connected');
    expect(leaveBeacons()).toHaveLength(0);
  });

  it('ends the call for this user once every rejoin failed', async () => {
    await startConnectedCall();
    vi.useFakeTimers();
    rtk.join = async () => {
      throw new Error('Could not connect to media server');
    };

    emit('roomLeft', { state: 'failed' });
    await runRejoin(totalRejoinWait);

    expect(call.status).not.toBe('connected');
    expect(call.callId).toBeNull();
    expect(leaveBeacons()).toHaveLength(1);
    // No connection to name: a rejoin attempt may have left the server a newer one.
    expect(beaconBody()).toEqual({});
    expect(toast.error).toHaveBeenCalledWith("Couldn't reconnect to the call. Call again to continue.");
    expect(toast.dismiss).toHaveBeenCalledWith(RECONNECT_TOAST);
  });

  it('says goodbye without an error when the call ended while rejoining', async () => {
    await startConnectedCall();
    vi.useFakeTimers();
    rtk.join = async () => {
      throw new Error('Could not connect to media server');
    };
    api.post.mockImplementation(async (path: string) => {
      if (path === '/chat-calls/call_1/join') throw new ApiError('Call is not joinable', 400);
      return { data: { callId: 'call_1', authToken: 'tok_1', callType: 'video' } };
    });

    emit('roomLeft', { state: 'failed' });
    await runRejoin(REJOIN_DELAYS_MS[1]);

    expect(call.status).toBe('ended');
    expect(call.callId).toBeNull();
    expect(leaveBeacons()).toHaveLength(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('stops rejoining when the user hangs up meanwhile', async () => {
    await startConnectedCall();
    const { default: RTK } = await import('@cloudflare/realtimekit');
    vi.useFakeTimers();
    rtk.join = async () => {
      throw new Error('Could not connect to media server');
    };

    emit('roomLeft', { state: 'failed' });
    await runRejoin();
    await act(async () => {
      await call.leaveCall();
    });
    expect(call.endReason).toBe('left');
    const clients = vi.mocked(RTK.init).mock.calls.length;
    await runRejoin(totalRejoinWait);

    expect(RTK.init).toHaveBeenCalledTimes(clients);
    expect(call.callId).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each(['ended', 'kicked'])('tears the call down on roomLeft "%s" without an error toast', async (state) => {
    await startConnectedCall();

    emit('roomLeft', { state });

    expect(call.status).toBe('ended');
    expect(call.endReason).toBe('ended');
    expect(call.meeting).toBeNull();
    expect(leaveBeacons()).toHaveLength(1);
    // Names the connection, so the server ignores it when this user's join
    // from another device was what dropped it.
    expect(beaconBody()).toEqual({ participantId: 'rtk_user_me' });
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('WeldChatCallProvider · connecting fast', () => {
  it('hands the room to the view as soon as RealtimeKit is set up, before the join completes', async () => {
    let finishJoin: () => void = () => undefined;
    rtk.join = () =>
      new Promise<void>((resolve) => {
        finishJoin = resolve;
      });
    mountChat();

    let starting: Promise<void> | undefined;
    await act(async () => {
      starting = call.startCall('ch_1', 'video');
    });

    await waitFor(() => expect(call.meeting).not.toBeNull());
    expect(call.status).toBe('connecting');

    await act(async () => {
      finishJoin();
      await starting;
    });
    emit('roomJoined', {});
    expect(call.status).toBe('connected');
  });

  /** Start a call whose RealtimeKit join hangs until the returned `settle` is called. */
  async function startWithPendingJoin() {
    let settle: (outcome: 'joined' | 'failed') => void = () => undefined;
    rtk.join = () =>
      new Promise<void>((resolve, reject) => {
        settle = (outcome) => (outcome === 'joined' ? resolve() : reject(new Error('join aborted')));
      });
    mountChat();
    let starting: Promise<void> | undefined;
    await act(async () => {
      starting = call.startCall('ch_1', 'video');
    });
    await waitFor(() => expect(call.meeting).not.toBeNull());
    return { starting: starting!, settle: (outcome: 'joined' | 'failed') => settle(outcome) };
  }

  it('ignores a join that completes after the user hung up while connecting', async () => {
    const { starting, settle } = await startWithPendingJoin();
    await act(async () => {
      await call.leaveCall();
    });
    expect(call.status).toBe('ended');
    rtk.log.length = 0;

    await act(async () => {
      settle('joined');
      await starting;
    });
    // The SDK reports the join it just finished: it does not bring the call back.
    emit('roomJoined', {});

    expect(call.status).toBe('ended');
    expect(sounds.playCallJoinSound).not.toHaveBeenCalled();
    // Out of the room the late join entered.
    expect(rtk.log).toContain('rtk:leave');
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(call.status).toBe('idle'), { timeout: 3_000 });
  });

  it('does not report a failure when the join fails because the user hung up', async () => {
    const { starting, settle } = await startWithPendingJoin();
    await act(async () => {
      await call.endCall();
    });

    await act(async () => {
      settle('failed');
      await starting;
    });

    expect(call.status).toBe('ended');
    expect(call.endReason).toBe('ended');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('joins a listed call with POST /join alone, taking the channel and type from its answer', async () => {
    api.post.mockImplementation(async () => ({
      data: {
        callId: 'call_5',
        channelId: 'ch_5',
        callType: 'video',
        authToken: 'tok_5',
        participants: [{ userId: 'user_host', leftAt: null }, { userId: 'user_gone', leftAt: '2026-11-17T15:00:00.000Z' }],
      },
    }));
    mountChat();

    await act(async () => {
      await call.joinCall('call_5');
    });

    const { default: RTK } = await import('@cloudflare/realtimekit');
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledWith('/chat-calls/call_5/join', {});
    expect(RTK.init).toHaveBeenCalledWith(
      expect.objectContaining({ authToken: 'tok_5', defaults: expect.objectContaining({ video: true }) }),
    );
    expect(call.channelId).toBe('ch_5');
    expect(call.callType).toBe('video');
    expect(call.callMemberIds).toEqual(['user_host']);
  });

  it('still joins against a server that leaves the channel out of the answer', async () => {
    api.post.mockImplementation(async () => ({ data: { callId: 'call_5', authToken: 'tok_5', participants: [] } }));
    mountChat();

    await act(async () => {
      await call.joinCall('call_5');
    });

    expect(api.get).toHaveBeenCalledWith('/chat-calls/call_5');
    expect(call.channelId).toBe('ch_2');
  });

  it('goes back to idle and says so when a call cannot be started', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    api.post.mockImplementation(async () => {
      throw new Error('500');
    });
    mountChat();

    await act(async () => {
      await expect(call.startCall('ch_1', 'voice')).rejects.toThrow('500');
    });

    expect(call.status).toBe('idle');
    expect(call.channelId).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("Couldn't start the call. Please try again.");
    expect(leaveBeacons()).toHaveLength(0);
  });

  it('backs out of the room and goes back to idle when the room cannot be joined', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rtk.join = async () => {
      throw new Error('ws failed');
    };
    mountChat();

    await act(async () => {
      await expect(call.startCall('ch_1', 'voice')).rejects.toThrow('ws failed');
    });

    expect(call.status).toBe('idle');
    expect(call.meeting).toBeNull();
    expect(rtk.log).toContain('rtk:leave');
    expect(toast.error).toHaveBeenCalledWith("Couldn't start the call. Please try again.");
  });
});

describe('WeldChatCallProvider · leaving on purpose', () => {
  it('leaves the RealtimeKit room before telling the backend, and reports the leave once', async () => {
    await startConnectedCall();
    rtk.log.length = 0;

    await act(async () => {
      await call.leaveCall();
    });

    // The backend ends the call only once RealtimeKit reports the room empty.
    expect(rtk.log.slice(0, 2)).toEqual(['rtk:leave', 'api:/chat-calls/call_1/leave']);
    expect(rtk.log.filter((entry) => entry === 'api:/chat-calls/call_1/leave')).toHaveLength(1);
    expect(leaveBeacons()).toHaveLength(0);
    expect(call.callId).toBeNull();
  });

  it('names the connection when the page closes during a call', async () => {
    await startConnectedCall();

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    await waitFor(() => expect(leaveBeacons()).toHaveLength(1));
    expect(beaconBody()).toEqual({ participantId: 'rtk_user_me' });
  });

  it('names the connection that hangs up, so a 1:1 call ends for the other person too', async () => {
    await startConnectedCall();

    await act(async () => {
      await call.leaveCall();
    });

    expect(api.post).toHaveBeenCalledWith('/chat-calls/call_1/leave', { participantId: 'rtk_user_me' });
  });

  it('says goodbye at once, before the backend answers, then closes the call view', async () => {
    await startConnectedCall();
    let answerLeave: (value: unknown) => void = () => undefined;
    api.post.mockImplementation(
      () =>
        new Promise((resolve) => {
          answerLeave = resolve;
        }),
    );

    let leaving: Promise<void> | undefined;
    await act(async () => {
      leaving = call.leaveCall();
    });

    expect(call.status).toBe('ended');
    expect(call.endReason).toBe('left');
    expect(call.meeting).toBeNull();
    // The channel stays, so the call view there shows the goodbye.
    expect(call.channelId).toBe('ch_1');
    expect(sounds.playCallLeaveSound).toHaveBeenCalledTimes(1);

    await act(async () => {
      answerLeave({});
      await leaving;
    });
    await waitFor(() => expect(call.status).toBe('idle'), { timeout: 3_000 });
    expect(call.channelId).toBeNull();
    expect(call.endReason).toBeNull();
  });

  it('drops the conversation\'s "call in progress" at once, so no Join row flashes as the chat comes back', async () => {
    const queryClient = new QueryClient();
    await startConnectedCall({ queryClient });
    queryClient.setQueryData(['weldchat', 'active-call', 'ch_1'], { data: { id: 'call_1', channelId: 'ch_1' } });
    // The backend has not answered the leave yet.
    api.post.mockImplementation(() => new Promise(() => undefined));

    await act(async () => {
      void call.leaveCall();
    });

    expect(call.status).toBe('ended');
    expect(queryClient.getQueryData(['weldchat', 'active-call', 'ch_1'])).toEqual({ data: null });
  });

  it('ends the call for everyone through /end', async () => {
    await startConnectedCall();

    await act(async () => {
      await call.endCall();
    });

    expect(api.post).toHaveBeenCalledWith('/chat-calls/call_1/end', {});
    expect(leaveBeacons()).toHaveLength(0);
    expect(call.status).toBe('ended');
    expect(call.endReason).toBe('ended');
    expect(sounds.playCallLeaveSound).toHaveBeenCalledTimes(1);
  });

  it('lets a new call take over from the goodbye', async () => {
    await startConnectedCall();
    await act(async () => {
      await call.leaveCall();
    });
    expect(call.status).toBe('ended');

    await act(async () => {
      await call.startCall('ch_3', 'voice');
    });

    expect(call.status).toBe('connecting');
    expect(call.channelId).toBe('ch_3');
    expect(call.duration).toBe(0);
    expect(call.endReason).toBeNull();
  });
});

describe('WeldChatCallProvider · in-call toggles', () => {
  it('mutes and unmutes the microphone', async () => {
    await startConnectedCall();

    act(() => call.toggleMute());
    expect(call.isMuted).toBe(true);
    expect(sounds.playMuteSound).toHaveBeenCalledTimes(1);

    act(() => call.toggleMute());
    expect(call.isMuted).toBe(false);
    expect(sounds.playUnmuteSound).toHaveBeenCalledTimes(1);
  });

  it('turns the camera off and on', async () => {
    await startConnectedCall();

    act(() => call.toggleVideo());
    expect(call.isVideoOff).toBe(true);

    act(() => call.toggleVideo());
    expect(call.isVideoOff).toBe(false);
  });

  it('stops a screen share', async () => {
    await startConnectedCall();

    act(() => call.stopScreenShare());

    expect(call.isScreenSharing).toBe(false);
    expect(sounds.playScreenShareSound).toHaveBeenCalledTimes(1);
  });
});

describe('WeldChatCallProvider · an incoming call', () => {
  it('rings as before when the user is idle', () => {
    mountChat();

    publish('call_incoming', incomingCall('call_2'));

    expect(call.incomingCall).toMatchObject(incomingCall('call_2'));
    expect(call.status).toBe('ringing-incoming');
  });

  it('still rings during a call, as the toast only: the live call is untouched', async () => {
    await startConnectedCall();

    publish('call_incoming', incomingCall('call_2'));

    expect(call.incomingCall).toMatchObject(incomingCall('call_2'));
    expect(call.status).toBe('connected');
    expect(call.callId).toBe('call_1');
    expect(call.meeting).not.toBeNull();
    // The ringtone only plays for an idle user, never over the live call.
    expect(sounds.playPhoneRingSound).not.toHaveBeenCalled();
  });

  it('does not ring for the call the user is already in', async () => {
    await startConnectedCall();

    publish('call_incoming', incomingCall('call_1'));

    expect(call.incomingCall).toBeNull();
  });

  it('declining during a call ends only the ring', async () => {
    await startConnectedCall();
    publish('call_incoming', incomingCall('call_2'));

    await act(async () => {
      await call.declineCall();
    });

    expect(api.post).toHaveBeenCalledWith('/chat-calls/call_2/decline', {});
    expect(call.incomingCall).toBeNull();
    expect(call.status).toBe('connected');
  });

  it('goes back to idle when an idle user declines', async () => {
    mountChat();
    publish('call_incoming', incomingCall('call_2'));

    await act(async () => {
      await call.declineCall();
    });

    expect(call.incomingCall).toBeNull();
    expect(call.status).toBe('idle');
  });

  it('keeps ringing after the live call ends', async () => {
    await startConnectedCall();
    publish('call_incoming', incomingCall('call_2'));

    await act(async () => {
      await call.leaveCall();
    });

    expect(call.status).toBe('ended');
    expect(call.incomingCall).toMatchObject(incomingCall('call_2'));
  });

  it('a ring during the goodbye takes the view over', async () => {
    await startConnectedCall();
    await act(async () => {
      await call.leaveCall();
    });

    publish('call_incoming', incomingCall('call_2'));

    expect(call.status).toBe('ringing-incoming');
    expect(call.channelId).toBeNull();
  });
});

describe('WeldChatCallProvider · answering fast', () => {
  /** prepare → tok_prepared, join → tok_join, everything else as usual. */
  function preparedTokens(join?: () => Promise<unknown>) {
    api.post.mockImplementation(async (path: string) => {
      rtk.log.push(`api:${path}`);
      if (path.endsWith('/prepare')) return { data: { callId: 'call_2', channelId: 'ch_2', callType: 'voice', authToken: 'tok_prepared' } };
      if (path.endsWith('/join') && join) return join();
      return { data: { callId: 'call_2', authToken: 'tok_join', participants: [] } };
    });
  }

  it('asks for a token as soon as the call rings', async () => {
    preparedTokens();
    mountChat();

    publish('call_incoming', incomingCall('call_2'));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/chat-calls/call_2/prepare', {}));
  });

  it('remembers who was in the call when it was answered, for the room to show them as connecting', async () => {
    preparedTokens(async () => ({
      data: {
        callId: 'call_2',
        authToken: 'tok_join',
        participants: [
          { userId: 'user_caller', leftAt: null },
          { userId: 'user_me', leftAt: null },
        ],
      },
    }));
    mountChat({ coordinator: true });
    publish('call_incoming', incomingCall('call_2'));

    await act(async () => {
      await call.acceptIncomingCall();
    });

    expect(call.isCallInitiator).toBe(false);
    expect(call.callMemberIds).toEqual(['user_caller', 'user_me']);
  });

  it('connects with the prepared token on accept, without fetching the call first', async () => {
    preparedTokens();
    mountChat({ coordinator: true });
    publish('call_incoming', incomingCall('call_2'));

    await act(async () => {
      await call.acceptIncomingCall();
    });

    const { default: RTK } = await import('@cloudflare/realtimekit');
    expect(RTK.init).toHaveBeenCalledWith(expect.objectContaining({ authToken: 'tok_prepared' }));
    expect(api.post).toHaveBeenCalledWith('/chat-calls/call_2/join', {});
    expect(api.get).not.toHaveBeenCalled();
    expect(call.callId).toBe('call_2');
    expect(call.channelId).toBe('ch_2');
  });

  it('joins the usual way when preparing failed', async () => {
    api.post.mockImplementation(async (path: string) => {
      if (path.endsWith('/prepare')) throw new Error('500');
      return { data: { callId: 'call_2', authToken: 'tok_join', participants: [] } };
    });
    mountChat({ coordinator: true });
    publish('call_incoming', incomingCall('call_2'));

    await act(async () => {
      await call.acceptIncomingCall();
    });

    const { default: RTK } = await import('@cloudflare/realtimekit');
    expect(RTK.init).toHaveBeenCalledWith(expect.objectContaining({ authToken: 'tok_join' }));
  });

  it('backs out of the room when the call ended while it rang', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    preparedTokens(async () => {
      throw new Error('Call is not joinable');
    });
    mountChat({ coordinator: true });
    publish('call_incoming', incomingCall('call_2'));

    await act(async () => {
      await expect(call.acceptIncomingCall()).rejects.toThrow('Call is not joinable');
    });

    await waitFor(() => expect(call.status).toBe('idle'));
    expect(rtk.log).toContain('rtk:leave');
    expect(call.callId).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("Couldn't join the call. It may have ended already.");
    // The answer never counted, so there is nothing to leave on the server.
    expect(rtk.log).not.toContain('api:/chat-calls/call_2/leave');
    expect(leaveBeacons()).toHaveLength(0);
  });
});

describe('WeldChatCallProvider · only one call at a time', () => {
  it('accepts right away when nothing else is live', async () => {
    mountChat({ coordinator: true });
    publish('call_incoming', incomingCall('call_2'));

    await act(async () => {
      await call.acceptIncomingCall();
    });

    expect(switchDialog?.dialog).toBeNull();
    expect(api.post).toHaveBeenCalledWith('/chat-calls/call_2/join', {});
    expect(call.callId).toBe('call_2');
    expect(call.incomingCall).toBeNull();
  });

  it('asks before accepting during a call, and leaves (not ends) that call when confirmed', async () => {
    await startConnectedCall({ coordinator: true });
    publish('call_incoming', incomingCall('call_2'));
    rtk.log.length = 0;
    api.get.mockClear();

    await act(async () => {
      void call.acceptIncomingCall();
    });

    expect(switchDialog?.dialog).toEqual({
      target: { kind: 'chat', label: 'the call from Alice' },
      current: 'your current call',
      switching: false,
    });
    // Nothing happened yet: still in call_1, and the ring is still up.
    expect(api.get).not.toHaveBeenCalled();
    expect(call.callId).toBe('call_1');
    expect(call.incomingCall).toMatchObject(incomingCall('call_2'));

    await act(async () => {
      await switchDialog?.confirm();
    });
    await waitFor(() => expect(call.callId).toBe('call_2'));

    expect(switchDialog?.dialog).toBeNull();
    expect(call.incomingCall).toBeNull();
    expect(rtk.log.filter((entry) => entry === 'api:/chat-calls/call_1/leave')).toHaveLength(1);
    expect(api.post).not.toHaveBeenCalledWith('/chat-calls/call_1/end', expect.anything());
    // Left call_1 first, then joined call_2.
    expect(rtk.log.indexOf('api:/chat-calls/call_1/leave')).toBeLessThan(rtk.log.indexOf('api:/chat-calls/call_2/join'));
    emit('roomJoined', {});
    await waitFor(() => expect(call.status).toBe('connected'));
  });

  it('stays in the call, and the ring stays up, when the user picks "Stay"', async () => {
    await startConnectedCall({ coordinator: true });
    publish('call_incoming', incomingCall('call_2'));
    await act(async () => {
      void call.acceptIncomingCall();
    });

    act(() => switchDialog?.dismiss());

    expect(switchDialog?.dialog).toBeNull();
    expect(call.callId).toBe('call_1');
    expect(call.status).toBe('connected');
    expect(call.incomingCall).toMatchObject(incomingCall('call_2'));
    expect(api.post).not.toHaveBeenCalledWith('/chat-calls/call_2/join', {});
  });

  it('asks before accepting during a WeldMeet meeting, and leaves the meeting when confirmed', async () => {
    const leaveMeeting = vi.fn(async () => undefined);
    mountChat({ coordinator: true, meetingLeave: leaveMeeting });
    publish('call_incoming', incomingCall('call_2'));
    // The meeting does not stop it from ringing.
    expect(call.status).toBe('ringing-incoming');

    await act(async () => {
      void call.acceptIncomingCall();
    });
    expect(switchDialog?.dialog?.current).toBe('the meeting "Standup"');
    expect(leaveMeeting).not.toHaveBeenCalled();

    await act(async () => {
      await switchDialog?.confirm();
    });
    await waitFor(() => expect(call.callId).toBe('call_2'));

    expect(leaveMeeting).toHaveBeenCalledTimes(1);
  });

  it('asks before starting a call during a meeting, and starts it once the meeting is left', async () => {
    const leaveMeeting = vi.fn(async () => undefined);
    mountChat({ coordinator: true, meetingLeave: leaveMeeting });

    await act(async () => {
      void call.startCall('ch_1', 'voice');
    });
    expect(api.post).not.toHaveBeenCalled();
    expect(switchDialog?.dialog?.target.kind).toBe('chat');

    await act(async () => {
      await switchDialog?.confirm();
    });
    await waitFor(() => expect(call.callId).toBe('call_1'));

    expect(leaveMeeting).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/chat-calls/start-and-join', { channelId: 'ch_1', callType: 'voice' });
  });

  it("asks before joining another channel's call during a call", async () => {
    await startConnectedCall({ coordinator: true });
    api.get.mockClear();

    await act(async () => {
      void call.joinCall('call_7');
    });

    expect(switchDialog?.dialog).not.toBeNull();
    expect(api.get).not.toHaveBeenCalled();
    expect(call.callId).toBe('call_1');
  });

  it('does nothing when asked to join the call it is already in', async () => {
    await startConnectedCall({ coordinator: true });
    api.get.mockClear();
    api.post.mockClear();

    await act(async () => {
      await call.joinCall('call_1');
    });

    expect(switchDialog?.dialog).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('can switch away from a call that is still connecting', async () => {
    let finishStart: (value: unknown) => void = () => undefined;
    mountChat({ coordinator: true });
    // The start-and-join request is still in flight.
    api.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishStart = resolve;
        }),
    );
    await act(async () => {
      void call.startCall('ch_1', 'voice');
    });
    expect(call.status).toBe('connecting');
    await act(async () => {
      void call.startCall('ch_3', 'voice');
    });
    expect(switchDialog?.dialog).not.toBeNull();

    // Confirming waits for the first call to get a call id and a room, and leaves that.
    let confirming: Promise<void> | undefined;
    await act(async () => {
      confirming = switchDialog?.confirm();
    });
    await act(async () => {
      finishStart({ data: { callId: 'call_1', authToken: 'tok_1' } });
      await Promise.resolve();
    });
    emit('roomJoined', {});
    await act(async () => {
      await confirming;
    });

    expect(api.post).toHaveBeenCalledWith('/chat-calls/call_1/leave', { participantId: 'rtk_user_me' });
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/chat-calls/start-and-join', { channelId: 'ch_3', callType: 'voice' }),
    );
  });
});

describe('WeldChatCallProvider · dropped for another call', () => {
  const SUPERSEDED = 'You left this call because you joined another call or meeting.';

  it('explains the kick when the server said it was for another call', async () => {
    await startConnectedCall();
    publish('call_superseded', { kind: 'chat', id: 'call_1', cfSessionId: 'rtk_user_me' });

    emit('roomLeft', { state: 'kicked' });

    expect(toast.info).toHaveBeenCalledWith(SUPERSEDED);
    expect(call.status).toBe('ended');
  });

  it('explains it too when the event lands just after the kick', async () => {
    await startConnectedCall();

    emit('roomLeft', { state: 'kicked' });
    publish('call_superseded', { kind: 'chat', id: 'call_1', cfSessionId: 'peer_me' });

    expect(toast.info).toHaveBeenCalledWith(SUPERSEDED);
  });

  it('matches on the call id when the event carries no participant id', async () => {
    await startConnectedCall();
    publish('call_superseded', { kind: 'chat', id: 'call_1', cfSessionId: null });

    emit('roomLeft', { state: 'kicked' });

    expect(toast.info).toHaveBeenCalledWith(SUPERSEDED);
  });

  it('says nothing when a kick has no such event', async () => {
    await startConnectedCall();

    emit('roomLeft', { state: 'kicked' });

    expect(toast.info).not.toHaveBeenCalled();
  });

  it('ignores an event about another call, a meeting, or another tab of the same call', async () => {
    await startConnectedCall();
    publish('call_superseded', { kind: 'chat', id: 'call_9', cfSessionId: null });
    publish('call_superseded', { kind: 'meet', id: 'call_1', cfSessionId: null });
    // The older tab of the same call was evicted: this one stays, and would not be kicked.
    publish('call_superseded', { kind: 'chat', id: 'call_1', cfSessionId: 'peer_other_tab' });

    emit('roomLeft', { state: 'kicked' });

    expect(toast.info).not.toHaveBeenCalled();
  });
});

describe('WeldChatCallProvider · the incoming call ringtone', () => {
  /** Mount the provider idle and deliver a `call_incoming` event on the user topic. */
  function ringIncoming() {
    mountChat();
    publish('call_incoming', { callId: 'call_9', channelId: 'ch_9', callType: 'voice', callerName: 'Sam' });
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rings on a loop while the popup is up, and goes quiet after 30s', () => {
    vi.useFakeTimers();
    ringIncoming();
    expect(call.status).toBe('ringing-incoming');
    expect(sounds.playPhoneRingSound).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(RING_REPEAT_MS * 2));
    expect(sounds.playPhoneRingSound).toHaveBeenCalledTimes(3);

    act(() => vi.advanceTimersByTime(60_000));
    const ringsAt30s = sounds.playPhoneRingSound.mock.calls.length;
    act(() => vi.advanceTimersByTime(60_000));
    expect(sounds.playPhoneRingSound).toHaveBeenCalledTimes(ringsAt30s);
    expect(call.status).toBe('ringing-incoming');
  });

  it('stops ringing when the call is answered in another tab or on another device', () => {
    vi.useFakeTimers();
    ringIncoming();

    publish('call_answered', { callId: 'call_9', channelId: 'ch_9' });

    expect(call.incomingCall).toBeNull();
    expect(call.status).toBe('idle');
    act(() => vi.advanceTimersByTime(10_000));
    expect(sounds.playPhoneRingSound).toHaveBeenCalledTimes(1);
  });

  it('stops ringing when the caller hangs up first', () => {
    ringIncoming();

    publish('call_ended', { callId: 'call_9', channelId: 'ch_9' });

    expect(call.incomingCall).toBeNull();
    expect(call.status).toBe('idle');
  });

  it('keeps ringing when another call is answered or ends', () => {
    ringIncoming();

    publish('call_answered', { callId: 'call_other', channelId: 'ch_other' });
    publish('call_ended', { callId: 'call_other', channelId: 'ch_other' });

    expect(call.incomingCall).toMatchObject({ callId: 'call_9' });
    expect(call.status).toBe('ringing-incoming');
  });

  it('an answer elsewhere during a call ends only the ring', async () => {
    await startConnectedCall();
    publish('call_incoming', { callId: 'call_9', channelId: 'ch_9', callType: 'voice', callerName: 'Sam' });

    publish('call_answered', { callId: 'call_9', channelId: 'ch_9' });

    expect(call.incomingCall).toBeNull();
    expect(call.status).toBe('connected');
    expect(call.callId).toBe('call_1');
  });

  it('stops ringing as soon as the call is declined', async () => {
    vi.useFakeTimers();
    ringIncoming();
    await act(async () => {
      await call.declineCall();
    });
    expect(call.status).toBe('idle');

    act(() => vi.advanceTimersByTime(10_000));
    expect(sounds.playPhoneRingSound).toHaveBeenCalledTimes(1);
  });
});

/** A client as the LiveKit adapter hands it out: the same surface, ids are the identity. */
function liveKitClient(identity: string) {
  return {
    self: {
      id: identity,
      userId: identity,
      get audioEnabled() {
        return rtk.self.audioEnabled;
      },
      get videoEnabled() {
        return rtk.self.videoEnabled;
      },
      on: (event: string, handler: Handler) => {
        rtk.handlers.set(event, handler);
      },
      off: vi.fn(),
      enableAudio: vi.fn(async () => undefined),
      disableAudio: vi.fn(async () => undefined),
      enableVideo: vi.fn(async () => undefined),
      disableVideo: vi.fn(async () => undefined),
      disableScreenShare: vi.fn(async () => undefined),
    },
    join: vi.fn(() => rtk.join()),
    leave: vi.fn(async () => {
      rtk.log.push('livekit:leave');
      rtk.handlers.get('roomLeft')?.({ state: 'left' });
    }),
  };
}

describe('WeldChatCallProvider · on LiveKit (the Kubernetes editions)', () => {
  const IDENTITY = 'user_me~n1';

  beforeEach(() => {
    video.target = { provider: 'livekit', url: 'wss://lk.test' };
    video.init.mockReset();
    video.init.mockImplementation(() => liveKitClient(IDENTITY));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    api.post.mockImplementation(async () => ({
      data: { callId: 'call_1', authToken: 'lk_token_1', callType: 'video' },
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('joins with the LiveKit client and the token the API handed out, not RealtimeKit', async () => {
    const { default: RTK } = await import('@cloudflare/realtimekit');
    vi.mocked(RTK.init).mockClear();

    await startConnectedCall();

    expect(video.init).toHaveBeenCalledTimes(1);
    expect(video.init).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'wss://lk.test',
        token: 'lk_token_1',
        defaults: { audio: true, video: true },
        // The suppressor runs on the microphone (getUserMedia patch), so the browser's own is off.
        noiseSuppression: false,
      }),
    );
    expect(RTK.init).not.toHaveBeenCalled();
    expect(call.status).toBe('connected');
  });

  it('fails the start, with the usual message, when no LiveKit server is configured', async () => {
    video.target = { provider: 'livekit', url: 'wss://lk.test' };
    video.init.mockImplementation(() => {
      throw new Error('LiveKit is the video provider, but no LiveKit server URL is configured');
    });
    mountChat();

    await act(async () => {
      await call.startCall('ch_1', 'video').catch(() => undefined);
    });

    expect(call.status).toBe('idle');
    expect(toast.error).toHaveBeenCalledWith("Couldn't start the call. Please try again.");
  });

  it('recognises its own identity (the stored cfSessionId) in call_superseded', async () => {
    await startConnectedCall();
    publish('call_superseded', { kind: 'chat', id: 'call_1', cfSessionId: IDENTITY });

    emit('roomLeft', { state: 'kicked' });

    expect(toast.info).toHaveBeenCalledWith('You left this call because you joined another call or meeting.');
    expect(call.status).toBe('ended');
  });

  it('ignores a call_superseded naming another connection of the same user (another tab)', async () => {
    await startConnectedCall();
    publish('call_superseded', { kind: 'chat', id: 'call_1', cfSessionId: 'user_me~other_tab' });

    emit('roomLeft', { state: 'kicked' });

    expect(toast.info).not.toHaveBeenCalled();
  });

  it('rejoins with a new LiveKit client when the connection gives up ("failed")', async () => {
    await startConnectedCall();
    vi.useFakeTimers();

    emit('roomLeft', { state: 'failed' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(video.init).toHaveBeenCalledTimes(2);
    expect(video.init).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'lk_token_1', url: 'wss://lk.test' }));
    emit('roomJoined', {});
    expect(call.status).toBe('connected');
    expect(call.callId).toBe('call_1');
  });

  it('leaves the LiveKit room on hang-up and tells the backend', async () => {
    await startConnectedCall();

    await act(async () => {
      await call.leaveCall();
    });

    expect(rtk.log).toContain('livekit:leave');
    expect(call.endReason).toBe('left');
    // The LiveKit identity is the participant id the server stored for this connection.
    expect(api.post).toHaveBeenCalledWith('/chat-calls/call_1/leave', { participantId: IDENTITY });
  });
});

describe('WeldChatCallProvider · on Global (no runtime config)', () => {
  it('keeps joining with RealtimeKit and never touches the LiveKit client', async () => {
    const { default: RTK } = await import('@cloudflare/realtimekit');
    vi.mocked(RTK.init).mockClear();
    video.init.mockClear();

    await startConnectedCall();

    expect(RTK.init).toHaveBeenCalledWith(expect.objectContaining({ authToken: 'tok_1' }));
    expect(video.init).not.toHaveBeenCalled();
  });
});
