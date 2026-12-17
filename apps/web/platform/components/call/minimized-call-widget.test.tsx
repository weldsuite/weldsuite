import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type RealtimeKitClient from '@cloudflare/realtimekit';
import { MinimizedCallWidget, type MinimizedCallWidgetProps } from './minimized-call-widget';
import type { CallPeer } from './pip-call-window';
import { fakePeer, fakeTrack, presenting, testLabels, withCamera } from './test-fixtures';

vi.mock('@/lib/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/router')>()),
  usePathname: () => '/weldmeet',
}));

// ─── The browser APIs jsdom doesn't have ─────────────────────────────────────

class FakeMediaStream {
  constructor(readonly tracks: MediaStreamTrack[] = []) {}
}

class FakeMediaMetadata {
  constructor(readonly init: MediaMetadataInit) {}
}

class FakePath2D {
  constructor(readonly d: string) {}
}

type Handler = (() => void) | null;

/** navigator.mediaSession, recording action handlers; `unsupported` actions throw like an older browser. */
function installMediaSession(unsupported: string[] = []) {
  const handlers = new Map<string, Handler>();
  const session = {
    playbackState: 'none' as MediaSessionPlaybackState,
    metadata: null as FakeMediaMetadata | null,
    setActionHandler: vi.fn((action: string, handler: Handler) => {
      if (unsupported.includes(action)) throw new TypeError(`unknown action ${action}`);
      handlers.set(action, handler);
    }),
    setMicrophoneActive: vi.fn(() => Promise.resolve()),
    setCameraActive: vi.fn(() => Promise.resolve()),
  };
  Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true });
  return { session, handlers, run: (action: string) => handlers.get(action)?.() };
}

/** A pop-out window: a real (iframe) document, whose close() fires pagehide like the browser's. */
function fakePipWindow() {
  const frame = document.createElement('iframe');
  document.body.appendChild(frame);
  const w = frame.contentWindow as Window;
  const close = vi.fn(() => { w.dispatchEvent(new Event('pagehide')); });
  Object.defineProperty(w, 'close', { value: close, configurable: true });
  return { w, close, body: () => within(w.document.body) };
}

interface DocumentPipStub {
  window: Window | null;
  requestWindow: ReturnType<typeof vi.fn>;
}

function installDocumentPip(open: () => Promise<Window>): DocumentPipStub {
  const api: DocumentPipStub = { window: null, requestWindow: vi.fn(open) };
  Object.assign(window, { documentPictureInPicture: api });
  return api;
}

function installVideoPip({ enabled = true, request = () => Promise.resolve({} as PictureInPictureWindow) } = {}) {
  let active = false;
  const requestPictureInPicture = vi.fn(() => request().then((w) => { active = true; return w; }));
  const exitPictureInPicture = vi.fn(() => { active = false; return Promise.resolve(); });
  Object.defineProperty(document, 'pictureInPictureEnabled', { value: enabled, configurable: true });
  // The video picture-in-picture was last asked of, while it is open.
  Object.defineProperty(document, 'pictureInPictureElement', {
    get: () => (active ? (requestPictureInPicture.mock.contexts.at(-1) as Element | undefined) ?? null : null),
    configurable: true,
  });
  HTMLVideoElement.prototype.requestPictureInPicture = requestPictureInPicture;
  document.exitPictureInPicture = exitPictureInPicture;
  return { requestPictureInPicture, exitPictureInPicture };
}

let hiddenTab = false;
function switchTab(hidden: boolean) {
  hiddenTab = hidden;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

const captureStream = vi.fn(() => new FakeMediaStream());
/** Every card painted on a canvas (its background fill). */
let cardPaints = 0;
const originalRequestPip = HTMLVideoElement.prototype.requestPictureInPicture;
const originalExitPip = document.exitPictureInPicture;

beforeEach(() => {
  vi.stubGlobal('MediaStream', FakeMediaStream);
  vi.stubGlobal('MediaMetadata', FakeMediaMetadata);
  vi.stubGlobal('Path2D', FakePath2D);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  cardPaints = 0;
  const ctx = new Proxy({}, {
    get: (_t, key) => {
      if (key === 'measureText') return () => ({ width: 10 });
      if (key === 'fillRect') return () => { cardPaints += 1; };
      return () => {};
    },
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  HTMLCanvasElement.prototype.captureStream = captureStream as unknown as HTMLCanvasElement['captureStream'];
  hiddenTab = false;
  Object.defineProperty(document, 'hidden', { get: () => hiddenTab, configurable: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  captureStream.mockClear();
  for (const key of ['mediaSession'] as const) Reflect.deleteProperty(navigator, key);
  for (const key of ['pictureInPictureEnabled', 'pictureInPictureElement', 'hidden', 'styleSheets']) {
    Reflect.deleteProperty(document, key);
  }
  Reflect.deleteProperty(window, 'documentPictureInPicture');
  HTMLVideoElement.prototype.requestPictureInPicture = originalRequestPip;
  document.exitPictureInPicture = originalExitPip;
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'captureStream');
  document.querySelectorAll('iframe, [data-module-content]').forEach((el) => el.remove());
  document.documentElement.removeAttribute('data-theme');
  window.history.replaceState({}, '', '/');
});

// ─── A call ──────────────────────────────────────────────────────────────────

/** A RealtimeKit client with the parts the widget reads, and a way to fire its events. */
function fakeMeeting(self: CallPeer, remotes: CallPeer[], lastActiveSpeaker: string | null = null) {
  const listeners = new Map<string, Set<() => void>>();
  const on = (event: string, cb: () => void) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)?.add(cb);
  };
  const removeListener = (event: string, cb: () => void) => { listeners.get(event)?.delete(cb); };
  const participants = {
    lastActiveSpeaker,
    on,
    removeListener,
    joined: { toArray: () => remotes, on, removeListener },
  };
  Object.assign(self, { on, removeListener });
  const meeting = { self, participants } as unknown as RealtimeKitClient;
  const emit = (event: string) => act(() => { listeners.get(event)?.forEach((cb) => cb()); });
  return { meeting, participants, remotes, emit };
}

const me = fakePeer('me', { name: 'Gert' });

function widgetProps(overrides: Partial<MinimizedCallWidgetProps> = {}): MinimizedCallWidgetProps {
  return {
    status: 'connected',
    meeting: fakeMeeting(me, []).meeting,
    title: 'Instant Meeting',
    appName: 'WeldMeet',
    duration: 754,
    isMuted: false,
    isVideoOff: false,
    isScreenSharing: false,
    handRaised: false,
    shouldShow: true,
    playsRemoteAudio: false,
    labels: testLabels,
    toggleMute: vi.fn(),
    toggleVideo: vi.fn(),
    startScreenShare: vi.fn(() => Promise.resolve()),
    stopScreenShare: vi.fn(),
    toggleHandRaise: vi.fn(),
    onLeave: vi.fn(),
    onExpand: vi.fn(),
    onPopOutClosed: vi.fn(),
    ...overrides,
  };
}

function renderWidget(overrides: Partial<MinimizedCallWidgetProps> = {}) {
  const props = widgetProps(overrides);
  const view = render(<MinimizedCallWidget {...props} />);
  const rerender = (next: Partial<MinimizedCallWidgetProps>) => {
    Object.assign(props, next);
    view.rerender(<MinimizedCallWidget {...props} />);
  };
  return { ...view, props, rerender };
}

const widgetRoot = () => document.querySelector('.group\\/pip') as HTMLElement;
const hiddenVideo = () => document.querySelector('video[style*="opacity"]') as HTMLVideoElement & { srcObject: FakeMediaStream };
const flush = () => act(async () => { await Promise.resolve(); });

// ─── The in-page widget ──────────────────────────────────────────────────────

describe('MinimizedCallWidget in the page', () => {
  it('shows the local participant while alone, with the running time for screen readers', () => {
    renderWidget();
    expect(within(widgetRoot()).getByText('You')).toBeInTheDocument();
    expect(within(widgetRoot()).getByText('12:34')).toHaveClass('sr-only');
    expect(widgetRoot()).not.toHaveAttribute('inert');
  });

  it('follows the active speaker', () => {
    const call = fakeMeeting(me, [fakePeer('ann', { name: 'Ann', audioEnabled: false }), fakePeer('bob', { name: 'Bob' })], 'bob');
    const { unmount } = renderWidget({ meeting: call.meeting });
    expect(within(widgetRoot()).getByText('Bob')).toBeInTheDocument();
    expect(widgetRoot().querySelector('.lucide-mic-off')).toBeNull();

    call.participants.lastActiveSpeaker = 'ann';
    call.emit('activeSpeaker');
    expect(within(widgetRoot()).getByText('Ann')).toBeInTheDocument();
    // Ann's mic is off.
    expect(widgetRoot().querySelector('.lucide-mic-off')).not.toBeNull();

    // Listeners go when the widget does.
    unmount();
    call.participants.lastActiveSpeaker = 'bob';
    expect(() => call.emit('activeSpeaker')).not.toThrow();
  });

  it('updates when someone joins', () => {
    const call = fakeMeeting(me, []);
    renderWidget({ meeting: call.meeting });
    call.remotes.push(fakePeer('cy', { name: 'Cy' }));
    call.emit('participantJoined');
    expect(within(widgetRoot()).getByText('Cy')).toBeInTheDocument();
  });

  it('plays the focused camera in the tile, and a presenter\'s screen letterboxed', () => {
    const { rerender } = renderWidget({ meeting: fakeMeeting(me, [withCamera('ann', { name: 'Ann' })]).meeting });
    const tile = widgetRoot().querySelector('video') as HTMLVideoElement & { srcObject: FakeMediaStream | null };
    expect(tile).toHaveClass('object-cover');
    expect(tile.srcObject?.tracks[0]?.id).toBe('ann-cam');

    rerender({ meeting: fakeMeeting(me, [presenting('bob', { name: 'Bob' })]).meeting });
    const screenTile = widgetRoot().querySelector('video') as HTMLVideoElement & { srcObject: FakeMediaStream | null };
    expect(screenTile).toHaveClass('object-contain');
    expect(screenTile.srcObject?.tracks[0]?.id).toBe('bob-screen');
  });

  it('mirrors the local camera and shows the local mute state', () => {
    renderWidget({ meeting: fakeMeeting(withCamera('me'), []).meeting, isMuted: true });
    expect(widgetRoot().querySelector('video')).toHaveClass('-scale-x-100');
    expect(widgetRoot().querySelectorAll('.lucide-mic-off').length).toBeGreaterThan(0);
  });

  it('hides on the minus button until it is due again', () => {
    const { rerender } = renderWidget();
    fireEvent.click(screen.getByTitle('Hide'));
    expect(widgetRoot()).toHaveAttribute('inert');
    rerender({ shouldShow: false });
    rerender({ shouldShow: true });
    expect(widgetRoot()).not.toHaveAttribute('inert');
  });

  it('opens the full call from the tile and from the open button', () => {
    const { props } = renderWidget();
    for (const button of screen.getAllByRole('button', { name: 'Open meeting' })) fireEvent.click(button);
    expect(props.onExpand).toHaveBeenCalledTimes(2);
  });

  it('starts and stops sharing the screen', async () => {
    const startScreenShare = vi.fn(() => Promise.reject(new Error('cancelled')));
    const { props, rerender } = renderWidget({ startScreenShare });
    fireEvent.click(screen.getByTitle('Share screen'));
    await flush();
    expect(startScreenShare).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));

    rerender({ isScreenSharing: true });
    fireEvent.click(screen.getByTitle('Stop sharing'));
    expect(props.stopScreenShare).toHaveBeenCalledOnce();
  });

  it('plays the others\' microphones and shared audio while no room view is mounted', () => {
    const ann = presenting('ann', { audioTrack: fakeTrack('ann-mic', 'audio') });
    const muted = fakePeer('bob', { audioEnabled: false, audioTrack: fakeTrack('bob-mic', 'audio') });
    const call = fakeMeeting(me, [ann, muted]);
    const { container, rerender, unmount } = renderWidget({ meeting: call.meeting, playsRemoteAudio: true });
    const audios = container.querySelectorAll('audio');
    expect(Array.from(audios, (a) => (a as HTMLAudioElement & { srcObject: FakeMediaStream }).srcObject.tracks[0]?.id)).toEqual([
      'ann-mic',
      'ann-screen-audio',
    ]);

    rerender({ playsRemoteAudio: false });
    expect(container.querySelectorAll('audio')).toHaveLength(0);
    unmount();
  });

  it('keeps clear of a side panel', async () => {
    const content = document.createElement('div');
    content.dataset.moduleContent = '';
    content.getBoundingClientRect = () => ({ width: 500, right: window.innerWidth - 480 }) as DOMRect;
    document.body.appendChild(content);
    renderWidget();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(widgetRoot().style.right).toBe(`${480 + 16}px`);
  });
});

// ─── The pop-out window ──────────────────────────────────────────────────────

describe('MinimizedCallWidget pop-out window', () => {
  it('opens the call in a Document Picture-in-Picture window, styled like the page', async () => {
    const pip = fakePipWindow();
    const dpip = installDocumentPip(() => Promise.resolve(pip.w));
    document.documentElement.setAttribute('data-theme', 'dark');
    Object.defineProperty(document, 'styleSheets', {
      configurable: true,
      value: [
        { cssRules: [{ cssText: '.a { color: red; }' }], href: null },
        { get cssRules(): never { throw new DOMException('cross-origin', 'SecurityError'); }, href: 'https://cdn.example.com/theme.css' },
        { get cssRules(): never { throw new DOMException('cross-origin', 'SecurityError'); }, href: null },
      ],
    });
    const call = fakeMeeting(me, [fakePeer('ann', { name: 'Ann' })]);
    renderWidget({ meeting: call.meeting });

    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();

    expect(dpip.requestWindow).toHaveBeenCalledWith({ width: 420, height: 320 });
    expect(pip.body().getByText('Instant Meeting')).toBeInTheDocument();
    expect(pip.body().getByText('Ann')).toBeInTheDocument();
    expect(pip.w.document.title).toBe('Instant Meeting');
    expect(pip.w.document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(pip.w.document.head.querySelector('style')?.textContent).toBe('.a { color: red; }');
    expect(pip.w.document.head.querySelector('link')).toHaveAttribute('href', 'https://cdn.example.com/theme.css');
    // The window shows the call; the in-page widget steps aside.
    expect(widgetRoot()).toHaveAttribute('inert');
  });

  it('goes back to the call in the tab from the window\'s open button', async () => {
    const pip = fakePipWindow();
    installDocumentPip(() => Promise.resolve(pip.w));
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {});
    const { props } = renderWidget();
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();

    fireEvent.click(pip.body().getByTitle('Open meeting'));
    expect(props.onExpand).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledOnce();
    expect(pip.close).toHaveBeenCalledOnce();
    expect(props.onPopOutClosed).toHaveBeenCalledOnce();
    expect(widgetRoot()).not.toHaveAttribute('inert');
  });

  it('runs the call controls from the window', async () => {
    const pip = fakePipWindow();
    installDocumentPip(() => Promise.resolve(pip.w));
    const { props } = renderWidget();
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();

    fireEvent.click(pip.body().getByTitle('Turn off microphone'));
    fireEvent.click(pip.body().getByTitle('Raise hand'));
    fireEvent.click(pip.body().getByRole('button', { name: 'Leave meeting' }));
    expect(props.toggleMute).toHaveBeenCalledOnce();
    expect(props.toggleHandRaise).toHaveBeenCalledOnce();
    expect(props.onLeave).toHaveBeenCalledOnce();
  });

  it('opens one window, however often it is asked', async () => {
    const pip = fakePipWindow();
    const dpip = installDocumentPip(() => Promise.resolve(pip.w));
    let open: () => void = () => {};
    renderWidget({ registerPopOut: (fn) => { open = fn; } });
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();
    act(() => open());
    expect(dpip.requestWindow).toHaveBeenCalledOnce();
  });

  it('closes a window that arrives after the call ended', async () => {
    const pip = fakePipWindow();
    let resolve: (w: Window) => void = () => {};
    installDocumentPip(() => new Promise((r) => { resolve = r; }));
    const { rerender, props } = renderWidget();
    fireEvent.click(screen.getByTitle('Pop out'));
    rerender({ status: 'ended' });
    resolve(pip.w);
    await flush();
    expect(pip.close).toHaveBeenCalledOnce();
    expect(pip.body().queryByText('Instant Meeting')).toBeNull();
    expect(props.onPopOutClosed).not.toHaveBeenCalled();
  });

  it('closes the window when the call ends, and when the widget goes away', async () => {
    const first = fakePipWindow();
    installDocumentPip(() => Promise.resolve(first.w));
    const { rerender, unmount } = renderWidget();
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();
    rerender({ status: 'ended' });
    expect(first.close).toHaveBeenCalled();

    const second = fakePipWindow();
    installDocumentPip(() => Promise.resolve(second.w));
    rerender({ status: 'connected' });
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();
    unmount();
    expect(second.close).toHaveBeenCalled();
  });

  it('logs a failed window, except when the browser wants a click first', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    installDocumentPip(() => Promise.reject(new DOMException('needs activation', 'NotAllowedError')));
    const { unmount } = renderWidget();
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();
    expect(error).not.toHaveBeenCalled();
    unmount();

    installDocumentPip(() => Promise.reject(new Error('boom')));
    renderWidget();
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();
    expect(error).toHaveBeenCalledWith('[MinimizedCall] Document PiP failed:', expect.any(Error));
  });

  it('falls back to the video picture-in-picture without Document PiP, and leaves it when the call ends', async () => {
    const pip = installVideoPip();
    const { rerender } = renderWidget({ meeting: fakeMeeting(me, [withCamera('ann')]).meeting });
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();
    expect(pip.requestPictureInPicture).toHaveBeenCalledOnce();
    expect(pip.requestPictureInPicture.mock.contexts[0]).toBe(hiddenVideo());
    // A second request while it is open does nothing.
    fireEvent.click(screen.getByTitle('Pop out'));
    expect(pip.requestPictureInPicture).toHaveBeenCalledOnce();

    rerender({ status: 'ended' });
    expect(pip.exitPictureInPicture).toHaveBeenCalledOnce();
  });

  it('logs a failed video picture-in-picture, except when the browser wants a click first', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    installVideoPip({ request: () => Promise.reject(new DOMException('needs activation', 'NotAllowedError')) });
    const { unmount } = renderWidget();
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();
    expect(error).not.toHaveBeenCalled();
    unmount();

    installVideoPip({ request: () => Promise.reject(new Error('boom')) });
    renderWidget();
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();
    expect(error).toHaveBeenCalledWith('[MinimizedCall] requestPictureInPicture failed:', expect.any(Error));
  });

  it('does nothing where the browser has no picture-in-picture at all', () => {
    const pip = installVideoPip({ enabled: false });
    renderWidget();
    fireEvent.click(screen.getByTitle('Pop out'));
    expect(pip.requestPictureInPicture).not.toHaveBeenCalled();
  });
});

// ─── The hidden video behind the plain video PiP ─────────────────────────────

describe('MinimizedCallWidget hidden PiP video', () => {
  it('shows the person on stage', () => {
    renderWidget({ meeting: fakeMeeting(me, [withCamera('ann')]).meeting });
    expect(hiddenVideo().srcObject.tracks[0]?.id).toBe('ann-cam');
    expect(captureStream).not.toHaveBeenCalled();
  });

  it('shows the drawn call card when nobody\'s camera is on, repainted', () => {
    vi.useFakeTimers();
    try {
      const { unmount } = renderWidget();
      expect(captureStream).toHaveBeenCalledWith(30);
      expect(hiddenVideo().srcObject).toBeInstanceOf(FakeMediaStream);
      expect(cardPaints).toBe(1);
      act(() => { vi.advanceTimersByTime(2000); });
      expect(cardPaints).toBe(3);
      // It stops painting once the video has a camera to show, or the widget is gone.
      unmount();
      act(() => { vi.advanceTimersByTime(2000); });
      expect(cardPaints).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the pre-warmed camera while joining', () => {
    renderWidget({ status: 'connecting', autoPictureInPicture: true, prewarmedVideoTrack: fakeTrack('prewarmed') });
    expect(hiddenVideo().srcObject.tracks[0]?.id).toBe('prewarmed');
  });

  it('keeps nudging the video back to playing', () => {
    vi.useFakeTimers();
    try {
      renderWidget();
      const play = vi.mocked(HTMLMediaElement.prototype.play);
      const before = play.mock.calls.length;
      act(() => { vi.advanceTimersByTime(500); });
      // jsdom's video stays paused, so every tick tries again.
      expect(play.mock.calls.length).toBeGreaterThan(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is not fed outside a call without auto picture-in-picture', () => {
    renderWidget({ status: 'idle' });
    expect(hiddenVideo().srcObject).toBeUndefined();
    expect(hiddenVideo()).not.toHaveAttribute('autopictureinpicture');
  });
});

// ─── The browser's automatic picture-in-picture (WeldMeet) ───────────────────

describe('MinimizedCallWidget automatic picture-in-picture', () => {
  it('names the call in the OS media session and offers mic, camera and hang-up', () => {
    const media = installMediaSession();
    const { props } = renderWidget({ autoPictureInPicture: true });
    expect(hiddenVideo()).toHaveAttribute('autopictureinpicture');
    expect(media.session.playbackState).toBe('playing');
    expect(media.session.metadata?.init).toEqual({ title: 'Instant Meeting', artist: 'WeldMeet' });
    expect(media.session.setMicrophoneActive).toHaveBeenCalledWith(true);
    expect(media.session.setCameraActive).toHaveBeenCalledWith(true);

    act(() => {
      media.run('togglemicrophone');
      media.run('togglecamera');
      media.run('hangup');
    });
    expect(props.toggleMute).toHaveBeenCalledOnce();
    expect(props.toggleVideo).toHaveBeenCalledOnce();
    expect(props.onLeave).toHaveBeenCalledOnce();
    // No play / pause button for a call.
    expect(media.handlers.has('play')).toBe(false);
    expect(media.handlers.has('pause')).toBe(false);
  });

  it('opens the pop-out when the browser asks, and closes it again back in the tab', async () => {
    const media = installMediaSession();
    const pip = fakePipWindow();
    const dpip = installDocumentPip(() => Promise.resolve(pip.w));
    const { props } = renderWidget({ autoPictureInPicture: true });

    switchTab(true);
    // The browser runs its action; the widget doesn't race it with a request of its own.
    expect(dpip.requestWindow).not.toHaveBeenCalled();
    act(() => media.run('enterpictureinpicture'));
    await flush();
    expect(dpip.requestWindow).toHaveBeenCalledOnce();
    expect(pip.body().getByText('Instant Meeting')).toBeInTheDocument();

    switchTab(false);
    expect(pip.close).toHaveBeenCalledOnce();
    expect(props.onPopOutClosed).toHaveBeenCalledOnce();
  });

  it('leaves a window the user opened themselves when they come back', async () => {
    installMediaSession();
    const pip = fakePipWindow();
    installDocumentPip(() => Promise.resolve(pip.w));
    renderWidget({ autoPictureInPicture: true });
    fireEvent.click(screen.getByTitle('Pop out'));
    await flush();
    switchTab(true);
    switchTab(false);
    expect(pip.close).not.toHaveBeenCalled();
  });

  it('never replaces another pop-out window', async () => {
    const media = installMediaSession();
    const dpip = installDocumentPip(() => Promise.resolve(fakePipWindow().w));
    dpip.window = fakePipWindow().w;
    renderWidget({ autoPictureInPicture: true });
    act(() => media.run('enterpictureinpicture'));
    await flush();
    expect(dpip.requestWindow).not.toHaveBeenCalled();
  });

  it('opens the video picture-in-picture on a tab switch where the browser has no action for it', async () => {
    installMediaSession(['enterpictureinpicture']);
    const pip = installVideoPip();
    renderWidget({ autoPictureInPicture: true, meeting: fakeMeeting(me, [withCamera('ann')]).meeting });

    switchTab(true);
    await flush();
    expect(pip.requestPictureInPicture).toHaveBeenCalledOnce();

    // Back in the tab, the automatic window closes.
    switchTab(false);
    expect(pip.exitPictureInPicture).toHaveBeenCalledOnce();
  });

  it('re-primes the hidden video when its picture-in-picture closes', () => {
    const media = installMediaSession();
    installVideoPip();
    renderWidget({ autoPictureInPicture: true });
    media.session.playbackState = 'paused';
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    const before = play.mock.calls.length;
    act(() => { hiddenVideo().dispatchEvent(new Event('leavepictureinpicture')); });
    expect(play.mock.calls.length).toBeGreaterThan(before);
    expect(media.session.playbackState).toBe('playing');
  });

  it('does not pop out from the pre-join preview', () => {
    const media = installMediaSession();
    renderWidget({ autoPictureInPicture: true, status: 'preview' });
    expect(media.handlers.has('enterpictureinpicture')).toBe(false);
    expect(media.session.playbackState).toBe('playing');
  });

  it('clears the media session when the call ends', () => {
    const media = installMediaSession();
    const { rerender } = renderWidget({ autoPictureInPicture: true });
    rerender({ status: 'ended' });
    expect(media.session.playbackState).toBe('none');
    expect(media.session.metadata).toBeNull();
    expect(media.handlers.get('enterpictureinpicture')).toBeNull();
    expect(media.handlers.get('togglemicrophone')).toBeNull();
  });

  it('leaves the media session alone without auto picture-in-picture (WeldChat)', () => {
    const media = installMediaSession();
    renderWidget();
    expect(media.session.setActionHandler).not.toHaveBeenCalled();
    expect(media.session.playbackState).toBe('none');
  });

  it('treats a click on a meeting page as starting a call', () => {
    const media = installMediaSession();
    renderWidget({ autoPictureInPicture: true, status: 'idle', autoPictureInPicturePathPrefix: '/weldmeet' });

    window.history.replaceState({}, '', '/weldcrm');
    fireEvent.pointerDown(document.body);
    expect(media.session.playbackState).toBe('none');

    window.history.replaceState({}, '', '/weldmeet');
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(media.session.playbackState).toBe('playing');
  });
});
