/**
 * Minimized call widget, shared by WeldMeet meetings and WeldChat calls.
 *
 * Google-Meet–style picture-in-picture panel: one edge-to-edge video tile
 * (presenter / active speaker / self) with hover-revealed hide / pop-out /
 * open buttons, above the call controls. It is purely presentational over a
 * RealtimeKit client; each module feeds it from its own call context:
 *   - app/weldmeet/components/meeting-pip-widget.tsx  (useWeldMeetCall)
 *   - app/weldchat/components/pip-call-widget.tsx     (useWeldChatCall)
 *
 * It also owns the call's window outside the browser tab:
 *   - the pop-out (Document Picture-in-Picture, ./pip-call-window.tsx): the
 *     people in the call and the controls, opened from the pop-out button or,
 *     for WeldMeet, by the browser itself when the user switches away during
 *     a meeting (the MediaSession `enterpictureinpicture` action);
 *   - a plain video PiP where Document PiP is missing: a hidden <video>
 *     showing the person on stage, or a drawn card of the call
 *     (./pip-card-canvas.ts) when nobody's camera is on.
 */

import { useEffect, useRef, useState, useCallback, useReducer } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from '@/lib/router';
import { MicOff, Maximize, Minus, PictureInPicture2 } from 'lucide-react';
import type RealtimeKitClient from '@cloudflare/realtimekit';
import type { RTKParticipant, RTKSelf } from '@cloudflare/realtimekit';
import { ParticipantAvatar, getPersonTheme, getInitials, useSpeakerOutput, useBreakoutParticipants } from '@weldsuite/weldmeet-ui';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@/lib/utils';
import { stripWorkspacePrefix } from '@/lib/workspace-url';
import { usePipCornerDrag } from './use-pip-corner-drag';
import type { MinimizedCallWidgetLabels } from './call-widget-labels';
import { CallWidgetControls } from './call-widget-controls';
import { PipCallWindow, type CallPeer } from './pip-call-window';
import { pickPipVideoTrack, selectPipLayout, type PipLayout } from './pip-layout';
import { PIP_CARD_HEIGHT, PIP_CARD_WIDTH, drawPipCard, pipCardCells, type PipCardState } from './pip-card-canvas';

export type { MinimizedCallWidgetLabels } from './call-widget-labels';

// Chromium's Document Picture-in-Picture API — not yet in the standard DOM lib types.
interface DocumentPictureInPictureAPI {
  readonly window: Window | null;
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

function getDocumentPip(): DocumentPictureInPictureAPI | undefined {
  return (window as Window & { documentPictureInPicture?: DocumentPictureInPictureAPI }).documentPictureInPicture;
}

/** Size the pop-out window opens at: a 16:9 stage between its title row and the controls. */
const POP_OUT_SIZE = { width: 420, height: 320 };

/** The call exists and may show outside the tab: joining or joined (not the pre-join preview). */
function isCallLive(status: string): boolean {
  return status === 'connecting' || status === 'connected';
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

/**
 * Width occupied by ANY open right-side panel, so the widget slides left and
 * sits next to it instead of being covered. Rather than wiring every panel's
 * own signal (notifications, calendar, WeldAgent, object/detail panels, …),
 * we measure the one thing they all affect: every module layout shrinks its
 * `[data-module-content]` wrapper from the right by the combined panel width.
 * So `viewport.right - content.right` IS the reserved width — one signal that
 * captures all current and future panels. Re-measured live via ResizeObserver
 * so the widget tracks the layout's width transition in lockstep.
 */
function usePanelWidth(pathname: string): number {
  const [panelWidth, setPanelWidth] = useState(0);
  useEffect(() => {
    let raf = 0;
    let observed: Element | null = null;
    // Frames left to wait for the new module's content to mount after a
    // navigation (the old one may still be detaching, or lazily loading).
    let retries = 60;
    const ro = new ResizeObserver(() => schedule());
    const measure = () => {
      const el = document.querySelector('[data-module-content]');
      const rect = el?.isConnected ? el.getBoundingClientRect() : null;
      if (!el || !rect || rect.width === 0) {
        // Detached or not laid out yet: its right edge (0) would read as a
        // full-width panel and push the widget off-screen. Try again shortly.
        setPanelWidth(0);
        if (retries-- > 0) schedule();
        return;
      }
      retries = 60;
      // Follow the content element across navigations: a module swap replaces it.
      if (el !== observed) {
        if (observed) ro.unobserve(observed);
        ro.observe(el);
        observed = el;
      }
      const reserved = Math.round(window.innerWidth - rect.right);
      // Ignore sub-panel noise (scrollbars etc.); real panels are ≥ ~480px.
      setPanelWidth(reserved > 24 ? reserved : 0);
    };
    function schedule() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    }
    schedule();
    window.addEventListener('resize', schedule);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(raf);
    };
  }, [pathname]);
  return panelWidth;
}

/** Re-render the widget whenever the participant list or self media changes. */
function useMeetingRenderTick(meeting: RealtimeKitClient | null, forceUpdate: () => void) {
  useEffect(() => {
    if (!meeting) return;
    const tick = () => forceUpdate();
    meeting.participants?.joined?.on?.('participantJoined', tick);
    meeting.participants?.joined?.on?.('participantLeft', tick);
    meeting.participants?.joined?.on?.('participantsCleared', tick);
    // Remote mic / camera changes too (e.g. the host muting the focused peer),
    // otherwise the muted indicator waits for an unrelated re-render.
    meeting.participants?.joined?.on?.('audioUpdate', tick);
    meeting.participants?.joined?.on?.('videoUpdate', tick);
    // A remote presenter's shared (tab / system) audio comes and goes with the share.
    meeting.participants?.joined?.on?.('screenShareUpdate', tick);
    meeting.self?.on?.('videoUpdate', tick);
    meeting.self?.on?.('audioUpdate', tick);
    return () => {
      try {
        meeting.participants?.joined?.removeListener?.('participantJoined', tick);
        meeting.participants?.joined?.removeListener?.('participantLeft', tick);
        meeting.participants?.joined?.removeListener?.('participantsCleared', tick);
        meeting.participants?.joined?.removeListener?.('audioUpdate', tick);
        meeting.participants?.joined?.removeListener?.('videoUpdate', tick);
        meeting.participants?.joined?.removeListener?.('screenShareUpdate', tick);
        meeting.self?.removeListener?.('videoUpdate', tick);
        meeting.self?.removeListener?.('audioUpdate', tick);
      } catch { /* ignore */ }
    };
  }, [meeting, forceUpdate]);
}

/**
 * RTK's dominant speaker: a server-side pick kept in
 * `participants.lastActiveSpeaker` (a peer id) and announced with
 * `activeSpeaker`. It never empties between turns, so the stage doesn't flicker.
 */
function useActiveSpeakerId(meeting: RealtimeKitClient | null): string | null {
  const [activeSpeakerId, setActiveSpeakerId] = useState<string | null>(null);
  useEffect(() => {
    const parts = meeting?.participants;
    if (!parts) {
      setActiveSpeakerId(null);
      return;
    }
    const sync = () => setActiveSpeakerId(parts.lastActiveSpeaker || null);
    sync();
    parts.on?.('activeSpeaker', sync);
    return () => {
      try { parts.removeListener?.('activeSpeaker', sync); } catch { /* ignore */ }
    };
  }, [meeting]);
  return activeSpeakerId;
}

/**
 * Hidden playback of one remote audio track (a participant's mic, or the audio
 * they share alongside their screen).
 *
 * Remote sound normally comes from the <audio> elements in the room view's
 * tiles. Those only exist while the room is mounted (the /room page or the
 * fullscreen overlay); anywhere else in the app this widget is the only thing
 * left that can play the call.
 */
function RemoteAudioSink({ track }: Readonly<{ track: MediaStreamTrack }>) {
  const ref = useRef<HTMLAudioElement>(null);
  // Play through the speaker picked in the call's device settings.
  useSpeakerOutput(ref);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = new MediaStream([track]);
    // autoPlay only starts the element's first stream; play() covers remounts.
    el.play().catch(() => { /* autoplay blocked / already playing */ });
    return () => { el.srcObject = null; };
  }, [track]);
  return <audio ref={ref} autoPlay />;
}

/**
 * Every remote participant's mic and shared-screen audio, while the room view
 * (which plays them itself) is not mounted. Rendered in the main document, not
 * in the Document PiP popup, so opening or closing the popup never cuts the
 * sound. `remotes` is already narrowed to the user's breakout room: people in
 * another room must stay silent here too.
 */
function RemoteAudio({ remotes }: Readonly<{ remotes: RTKParticipant[] }>) {
  return (
    <>
      {remotes.map((p) => {
        const mic = p.audioEnabled ? p.audioTrack : null;
        const share = p.screenShareEnabled ? p.screenShareTracks?.audio : null;
        return (
          <span key={p.id} hidden>
            {mic && <RemoteAudioSink track={mic} />}
            {share && <RemoteAudioSink track={share} />}
          </span>
        );
      })}
    </>
  );
}

/**
 * A continuously repainted canvas of the call card (who is in the call, who is
 * muted, the title and running time), read from `stateRef` on every paint.
 */
function createCardStream(stateRef: React.RefObject<PipCardState>): { stream: MediaStream; stop: () => void } {
  // Repainted every second and captured at 30fps. captureStream(1) produces a
  // single static frame, which Chrome's auto-PiP heuristic treats as "not
  // actively playing" — the tab-switch trigger then never fires until
  // something else (a real track or a user gesture) wakes the video up.
  const canvas = document.createElement('canvas');
  canvas.width = PIP_CARD_WIDTH;
  canvas.height = PIP_CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  const paint = () => {
    if (ctx) drawPipCard(ctx, stateRef.current);
  };
  paint();
  const timer = setInterval(paint, 1000);
  return { stream: canvas.captureStream(30), stop: () => clearInterval(timer) };
}

/**
 * Keep the hidden video continuously playing on the highest-fidelity stream we
 * have (a live/pre-warmed track, else the drawn call card).
 */
function useHiddenPipStream(
  pipVideoRef: React.RefObject<HTMLVideoElement | null>,
  activeRealTrack: MediaStreamTrack | null,
  cardStateRef: React.RefObject<PipCardState>,
  enabled: boolean,
) {
  useEffect(() => {
    const video = pipVideoRef.current;
    if (!video || !enabled) return;

    let stopCard: (() => void) | null = null;

    if (activeRealTrack) {
      video.srcObject = new MediaStream([activeRealTrack]);
    } else {
      const card = createCardStream(cardStateRef);
      stopCard = card.stop;
      video.srcObject = card.stream;
    }

    // Some autoplay paths (off-screen muted video, no recent gesture) leave
    // the video paused. Retry until it actually plays, then keep nudging it
    // back if Chrome later pauses it (notably right after exiting PiP). The
    // 250ms cadence is what guarantees the video is unpaused before the user
    // can switch tabs again — at 1s, fast back-and-forth tab switches catch
    // the video paused and Chrome then skips auto-PiP.
    const tryPlay = () => video.play().catch(() => {});
    void tryPlay();
    const playRetryTimer = setInterval(() => {
      if (video.paused) void tryPlay();
    }, 250);

    return () => {
      if (stopCard) stopCard();
      clearInterval(playRetryTimer);
    };
  }, [activeRealTrack, cardStateRef, pipVideoRef, enabled]);
}

/** Run `fn`, ignoring any error (unsupported browser API). */
function tryIgnore(fn: () => void): void {
  try { fn(); } catch { /* ignore */ }
}

/** MediaSession actions of a call; Chromium names, not all in the DOM lib types yet. */
type CallMediaSessionAction = 'enterpictureinpicture' | 'togglemicrophone' | 'togglecamera' | 'hangup';

/** Set (or clear) a MediaSession action handler. False when the browser doesn't know the action. */
function setCallMediaAction(action: CallMediaSessionAction, handler: (() => void) | null): boolean {
  if (!('mediaSession' in navigator)) return false;
  try {
    navigator.mediaSession.setActionHandler(action as string as MediaSessionAction, handler);
    return true;
  } catch {
    return false;
  }
}

/**
 * The browser's automatic picture-in-picture (Chrome 120+): when the user
 * switches away from the tab while a site captures the camera or microphone,
 * Chrome runs the `enterpictureinpicture` action, which may open the Document
 * PiP window without a click. Registered only while a call is live, so the
 * pre-join preview (camera on, no call yet) never pops out.
 *
 * Returns a ref that says whether the browser knows the action; where it
 * doesn't, the visibility listener tries a pop-out itself.
 */
function useAutoPipAction(openAutoPip: () => void, enabled: boolean): React.RefObject<boolean> {
  const openRef = useRef(openAutoPip);
  useEffect(() => { openRef.current = openAutoPip; }, [openAutoPip]);
  const supportedRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      supportedRef.current = false;
      return;
    }
    supportedRef.current = setCallMediaAction('enterpictureinpicture', () => openRef.current());
    return () => {
      setCallMediaAction('enterpictureinpicture', null);
      supportedRef.current = false;
    };
  }, [enabled]);

  return supportedRef;
}

interface ConferencingActions {
  toggleMute: () => void;
  toggleVideo: () => void;
  onLeave: () => void;
}

/**
 * Mic, camera and hang-up buttons in the browser's own video PiP window (and
 * its media controls), through the MediaSession video-conferencing actions.
 * They replace the play/pause button a call has no use for.
 */
function useConferencingActions(actions: ConferencingActions, isMuted: boolean, isVideoOff: boolean, enabled: boolean) {
  const actionsRef = useRef(actions);
  useEffect(() => { actionsRef.current = actions; }, [actions]);

  useEffect(() => {
    if (!enabled) return;
    setCallMediaAction('togglemicrophone', () => actionsRef.current.toggleMute());
    setCallMediaAction('togglecamera', () => actionsRef.current.toggleVideo());
    setCallMediaAction('hangup', () => actionsRef.current.onLeave());
    return () => {
      setCallMediaAction('togglemicrophone', null);
      setCallMediaAction('togglecamera', null);
      setCallMediaAction('hangup', null);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession as MediaSession & {
      setMicrophoneActive?: (active: boolean) => unknown;
      setCameraActive?: (active: boolean) => unknown;
    };
    tryIgnore(() => { void Promise.resolve(session.setMicrophoneActive?.(!isMuted)).catch(() => {}); });
    tryIgnore(() => { void Promise.resolve(session.setCameraActive?.(!isVideoOff)).catch(() => {}); });
  }, [enabled, isMuted, isVideoOff]);
}

/**
 * Flip playbackState to 'playing' as soon as a meeting starts negotiating
 * (`connecting`), not just after `connected`, and name the call in the OS
 * media controls. Reset to 'none' when the meeting ends so a later tab-switch
 * doesn't treat a stale session as playing.
 */
function useMediaSessionPlaybackState(status: string, meetingTitle: string, enabled: boolean, appName: string) {
  useEffect(() => {
    if (!enabled || !('mediaSession' in navigator)) return;
    if (status === 'connected' || status === 'connecting' || status === 'preview') {
      tryIgnore(() => { navigator.mediaSession.playbackState = 'playing'; });
      navigator.mediaSession.metadata = new MediaMetadata({
        title: meetingTitle || appName,
        artist: appName,
      });
    } else if (status === 'idle' || status === 'ended') {
      tryIgnore(() => { navigator.mediaSession.playbackState = 'none'; });
      navigator.mediaSession.metadata = null;
    }
  }, [status, meetingTitle, enabled, appName]);
}

/**
 * React to the tab being hidden and shown again during a live call.
 *
 * Hidden: only where the browser has no `enterpictureinpicture` action does
 * this try a pop-out itself (it needs a recent click, so it often can't).
 * Where the action exists, the browser runs it; trying here as well started
 * a second request that raced the browser's and could leave no window at all.
 *
 * Shown: close whatever opened automatically (Chrome closes its automatic
 * window on its own; this covers the rest), and re-prime the hidden video
 * when its PiP closes so the next tab switch is eligible again.
 */
function usePipVisibilityListeners(
  live: boolean,
  autoPictureInPicture: boolean,
  autoActionSupportedRef: React.RefObject<boolean>,
  pipVideoRef: React.RefObject<HTMLVideoElement | null>,
  openAutoPipRef: React.RefObject<() => void>,
  closeAutoPipRef: React.RefObject<() => void>,
  exitNativePipRef: React.RefObject<() => void>,
) {
  useEffect(() => {
    if (!live || !autoPictureInPicture) return;
    const onVisChange = () => {
      if (document.hidden) {
        if (!autoActionSupportedRef.current) openAutoPipRef.current();
      } else {
        closeAutoPipRef.current();
      }
    };
    const onPiPLeave = () => { exitNativePipRef.current(); };
    const videoEl = pipVideoRef.current;

    document.addEventListener('visibilitychange', onVisChange);
    videoEl?.addEventListener('leavepictureinpicture', onPiPLeave);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      videoEl?.removeEventListener('leavepictureinpicture', onPiPLeave);
    };
  }, [live, autoPictureInPicture, autoActionSupportedRef, pipVideoRef, openAutoPipRef, closeAutoPipRef, exitNativePipRef]);
}

/**
 * Capture user gestures globally and ALWAYS — not gated on status — so the
 * very click that starts the instant meeting is what promotes the hidden
 * video to "user-initiated playback" (its plain video PiP is the fallback
 * where Document PiP is missing). The widget mounts in the app shell, so
 * registering at mount means the "Instant Meeting" click in another component
 * is observed in the capture phase before any navigation.
 *
 * For the click that STARTS a meeting (status is still 'idle' until RTK
 * reaches 'connecting' a moment later), we gate by pathname: any click
 * while on a `contextPathPrefix` URL (e.g. `/weldmeet`) is treated as
 * meeting-context, so we both play() the video AND mark MediaSession
 * 'playing' immediately. Random clicks elsewhere on the platform skip the
 * playbackState change so they don't leave a stale session behind.
 */
function useGestureMediaSessionPromotion(
  pipVideoRef: React.RefObject<HTMLVideoElement | null>,
  statusRef: React.RefObject<string>,
  enabled: boolean,
  contextPathPrefix: string | undefined,
) {
  useEffect(() => {
    if (!enabled) return;
    const isMeetingContext = () =>
      statusRef.current === 'connecting' ||
      statusRef.current === 'connected' ||
      statusRef.current === 'preview' ||
      (!!contextPathPrefix &&
        typeof window !== 'undefined' &&
        stripWorkspacePrefix(window.location.pathname).startsWith(contextPathPrefix));
    const onUserGesture = () => {
      const v = pipVideoRef.current;
      if (v?.paused) v.play().catch(() => {});
      if (isMeetingContext() && 'mediaSession' in navigator) {
        tryIgnore(() => { navigator.mediaSession.playbackState = 'playing'; });
      }
    };
    document.addEventListener('pointerdown', onUserGesture, { capture: true });
    document.addEventListener('keydown', onUserGesture, { capture: true });
    return () => {
      document.removeEventListener('pointerdown', onUserGesture, { capture: true });
      document.removeEventListener('keydown', onUserGesture, { capture: true });
    };
  }, [pipVideoRef, statusRef, enabled, contextPathPrefix]);
}

/**
 * Copy what the pop-out needs from the main document: every stylesheet (so
 * Tailwind utilities and the theme's custom properties work) and every
 * attribute of <html> (the dark class, theme data attributes, lang, dir).
 */
function preparePopOutDocument(w: Window, title: string) {
  Array.from(document.styleSheets).forEach((sheet) => {
    try {
      const rules = Array.from(sheet.cssRules ?? [])
        .map((r) => r.cssText)
        .join('\n');
      const style = w.document.createElement('style');
      style.textContent = rules;
      w.document.head.appendChild(style);
    } catch {
      // Cross-origin sheet: its rules can't be read, so link it by URL.
      if (sheet.href) {
        const link = w.document.createElement('link');
        link.rel = 'stylesheet';
        link.href = sheet.href;
        w.document.head.appendChild(link);
      }
    }
  });
  for (const { name, value } of Array.from(document.documentElement.attributes)) {
    w.document.documentElement.setAttribute(name, value);
  }
  w.document.title = title;
  w.document.body.style.margin = '0';
}

/**
 * Pick the most relevant participant — a remote presenter (showing their
 * screen), else whoever is talking, else the first remote, else self — and
 * derive everything the tile needs to render.
 */
function deriveFocusedParticipant(
  meeting: RealtimeKitClient | null,
  remoteParticipants: RTKParticipant[],
  activeSpeakerId: string | null,
  t: MinimizedCallWidgetLabels,
) {
  const presenter = remoteParticipants.find((p) => p.screenShareEnabled && p.screenShareTracks?.video);
  const speaker = activeSpeakerId ? remoteParticipants.find((p) => p.id === activeSpeakerId) : undefined;
  const remote = presenter ?? speaker ?? remoteParticipants[0];
  const focused = remote ?? meeting?.self ?? null;
  const focusedIsSelf = !remote;
  const focusedName = focused?.name || (focusedIsSelf ? t.you : t.participant);
  const focusedHasVideo = !!(focused?.videoEnabled && focused?.videoTrack);
  const screenTrack = presenter?.screenShareTracks?.video ?? null;
  const focusedIsScreen = !!screenTrack;
  const focusedTrack = screenTrack ?? (focusedHasVideo ? focused.videoTrack : null);

  // Camera-off appearance — the same ParticipantAvatar as the maximized
  // ParticipantTile, on a neutral tile. Seed mirrors the tile's
  // (customParticipantId → userId → id → name) so avatar colors agree.
  const focusedTheme = getPersonTheme(
    String(focused?.customParticipantId ?? focused?.userId ?? focused?.id ?? focusedName),
  );
  const focusedInitials = getInitials(focusedName);

  return { focused, focusedIsSelf, focusedIsScreen, focusedName, focusedTrack, focusedTheme, focusedInitials };
}

type FocusedParticipant = ReturnType<typeof deriveFocusedParticipant>;

function widgetClassName({
  isDragging,
  shouldShow,
  hasAnimated,
}: {
  isDragging: boolean;
  shouldShow: boolean;
  hasAnimated: boolean;
}): string {
  const visibilityClass = shouldShow ? 'opacity-100' : 'opacity-0 pointer-events-none sr-only';
  return cn(
    'group/pip bg-card overflow-hidden',
    // z-50 at the body level (see the portal below): above the app rail
    // and module sidebar, below dialogs and menus opened afterwards.
    'fixed z-50 w-[290px] rounded-[12px] shadow-2xl ring-1 ring-border cursor-grab [&_img]:select-none',
    isDragging && 'cursor-grabbing select-none',
    visibilityClass,
    !hasAnimated && shouldShow && !isDragging && 'animate-in slide-in-from-bottom-4 fade-in duration-300',
  );
}

interface PipVideoAreaProps {
  t: MinimizedCallWidgetLabels;
  focus: FocusedParticipant;
  isMuted: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onExpand: () => void;
  onPopOut: () => void;
  onHide: () => void;
}

const QUICK_ACTION_CLASS =
  'flex h-7 w-7 items-center justify-center rounded-md bg-black/60 hover:bg-black/75 text-white transition-colors';

/** Video / avatar area — runs edge to edge at the top of the panel. */
function PipVideoArea({ t, focus, isMuted, videoRef, onExpand, onPopOut, onHide }: Readonly<PipVideoAreaProps>) {
  const { focused, focusedIsSelf, focusedIsScreen, focusedName, focusedTrack, focusedTheme, focusedInitials } = focus;
  const showMutedIcon = focusedIsSelf ? isMuted : !focused?.audioEnabled;
  return (
    <div
      className={cn(
        'relative h-[180px] w-full cursor-pointer overflow-hidden',
        focusedIsScreen ? 'bg-black' : 'bg-muted dark:bg-background',
      )}
    >
      {focusedTrack ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          // Fed a video-only stream (the focused participant's camera or
          // shared screen); remote audio plays through RemoteAudioSink instead.
          muted
          className={cn(
            'absolute inset-0 w-full h-full',
            // A shared screen is shown whole (letterboxed), never cropped or mirrored.
            focusedIsScreen ? 'object-contain' : 'object-cover',
            focusedIsSelf && '-scale-x-100',
          )}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <ParticipantAvatar
            initials={focusedInitials}
            color={focusedTheme.avatar}
            picture={focused?.picture}
            className="h-12 w-12 !rounded-[30%] text-base"
          />
        </div>
      )}

      {/* Bottom-left: name tag — matches ParticipantTile's design in the expanded meeting view */}
      <div className="absolute bottom-2 left-2 flex items-center gap-1 bg-black/60 text-white text-xs px-2 py-1 rounded-[6px] max-w-[70%]">
        {showMutedIcon && <MicOff className="h-3 w-3 shrink-0" />}
        <span className="truncate">{focusedIsSelf ? t.you : focusedName}</span>
      </div>

      {/* Top-right: hover-revealed quick actions */}
      <div className="absolute top-2 right-2 z-[1] flex items-center gap-1 opacity-0 group-hover/pip:opacity-100 transition-opacity duration-150">
        <Button
          variant="ghost"
          size="icon"
          onClick={(e) => { e.stopPropagation(); onHide(); }}
          title={t.hide}
          className={QUICK_ACTION_CLASS}
        >
          <Minus className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={(e) => { e.stopPropagation(); onPopOut(); }}
          title={t.popOut}
          className={QUICK_ACTION_CLASS}
        >
          <PictureInPicture2 className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={(e) => { e.stopPropagation(); onExpand(); }}
          title={t.open}
          className={QUICK_ACTION_CLASS}
        >
          <Maximize className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Click-to-expand surface covering the whole tile. It is a real button (keyboard and
          screen-reader friendly); data-drag-surface lets it still start a corner drag. */}
      <button
        type="button"
        data-drag-surface
        aria-label={t.open}
        onClick={onExpand}
        className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      />
    </div>
  );
}

/** What the drawn call card shows (title, time, the people, a note). */
function buildCardState(
  layout: PipLayout<CallPeer>,
  t: MinimizedCallWidgetLabels,
  title: string,
  duration: number,
  isMuted: boolean,
  connecting: boolean,
): PipCardState {
  let note: string | null = null;
  if (connecting) note = t.connecting;
  else if (layout.kind === 'solo') note = t.waitingForOthers;
  const hidden = layout.kind === 'grid' ? layout.hidden : 0;
  return {
    title,
    duration,
    note,
    cells: pipCardCells(layout, isMuted, t),
    moreLabel: hidden > 0 ? t.moreParticipants.replace('{count}', String(hidden)) : null,
  };
}

export interface MinimizedCallWidgetProps {
  /** Call lifecycle; the widget is live only while `'connected'`. */
  status: string;
  meeting: RealtimeKitClient | null;
  /** Shown in the pop-out window and the OS media session. */
  title: string;
  /** App name for the OS media session (e.g. "WeldMeet"). */
  appName: string;
  duration: number;
  isMuted: boolean;
  isVideoOff: boolean;
  isScreenSharing: boolean;
  handRaised: boolean;
  /** Whether the widget is due: connected, and the full call view is not on screen. */
  shouldShow: boolean;
  /** Play remote audio here (true whenever no room view is mounted to play it). */
  playsRemoteAudio: boolean;
  labels: MinimizedCallWidgetLabels;
  toggleMute: () => void;
  toggleVideo: () => void;
  startScreenShare: (constraints?: DisplayMediaStreamOptions) => Promise<void>;
  stopScreenShare: () => void;
  toggleHandRaise: () => void;
  onLeave: () => void;
  /** Back to the full call view (tile click, "Open" button / menu item). */
  onExpand: () => void;
  /** The Document PiP pop-out window was closed by the user. */
  onPopOutClosed: () => void;
  /** Adds "Copy joining info" to the More menu. */
  onCopyJoiningInfo?: () => void;
  /** Hands the pop-out opener to the call context (in-call menus can trigger it). */
  registerPopOut?: (fn: () => void) => void;
  /**
   * Pop the call out of the tab automatically when the user switches away
   * (WeldMeet). Off: the pop-out only opens from its button.
   */
  autoPictureInPicture?: boolean;
  /** With auto-PiP: a click on a URL under this prefix counts as starting a call. */
  autoPictureInPicturePathPrefix?: string;
  /** Pre-acquired camera track that keeps the hidden PiP video live before joining. */
  prewarmedVideoTrack?: MediaStreamTrack | null;
}

/**
 * Shown bottom-right when the user navigates away from the call (or explicitly
 * minimizes). The underlying RTK call client lives on the module's call
 * provider at the app-shell level, so the call stays alive across navigation.
 */
export function MinimizedCallWidget({
  status,
  meeting,
  title: meetingTitle,
  appName,
  duration,
  isMuted,
  isVideoOff,
  isScreenSharing,
  handRaised,
  shouldShow,
  playsRemoteAudio,
  labels: t,
  toggleMute,
  toggleVideo,
  startScreenShare,
  stopScreenShare,
  toggleHandRaise,
  onLeave,
  onExpand,
  onPopOutClosed,
  onCopyJoiningInfo,
  registerPopOut,
  autoPictureInPicture = false,
  autoPictureInPicturePathPrefix,
  prewarmedVideoTrack = null,
}: Readonly<MinimizedCallWidgetProps>) {
  const pathname = usePathname();
  const videoRef = useRef<HTMLVideoElement>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipActiveRef = useRef(false);
  const hasAnimatedRef = useRef(false);
  const [, forceUpdate] = useReducer((n: number) => n + 1, 0);
  // The Document PiP pop-out window. The ref is set the moment the window
  // exists (state follows on the next render), so a second request in the
  // same tick sees it.
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  // Whatever is open outside the tab (pop-out or video PiP) was opened by
  // the browser on a tab switch, not by the user: it closes when they're back.
  const autoOpenedRef = useRef(false);
  // Hidden via the widget's minus button — the call itself keeps running.
  const [hidden, setHidden] = useState(false);
  const panelWidth = usePanelWidth(pathname);
  const live = isCallLive(status);

  // Always-current status, for handlers registered once (MediaSession, gestures).
  const statusRef = useRef(status);
  useEffect(() => { statusRef.current = status; }, [status]);
  const onPopOutClosedRef = useRef(onPopOutClosed);
  useEffect(() => { onPopOutClosedRef.current = onPopOutClosed; }, [onPopOutClosed]);
  const titleRef = useRef(meetingTitle);
  useEffect(() => { titleRef.current = meetingTitle; }, [meetingTitle]);

  // Drag-to-corner for the in-page minimized widget.
  const widgetRef = useRef<HTMLDivElement>(null);

  // Hiding lasts until the widget would go away anyway (back on the call
  // page, or the call ended) — the next time it is due, it shows again.
  useEffect(() => {
    if (!shouldShow) setHidden(false);
  }, [shouldShow]);
  // While the pop-out window is open it shows the call instead.
  const isVisible = shouldShow && !hidden && !pipWindow;
  const pipDrag = usePipCornerDrag(widgetRef, { panelWidth, enabled: isVisible });

  useMeetingRenderTick(meeting, forceUpdate);
  const activeSpeakerId = useActiveSpeakerId(meeting);

  // While breakout rooms are open, only people from the user's own room may
  // be shown and heard here; the first entry is the local participant.
  const roomParticipants = useBreakoutParticipants(meeting, [
    ...(meeting ? [meeting.self as RTKSelf | RTKParticipant] : []),
    ...(meeting?.participants?.joined?.toArray?.() ?? []),
  ]);
  const remoteParticipants = roomParticipants.slice(1) as RTKParticipant[];
  const focus = deriveFocusedParticipant(meeting, remoteParticipants, activeSpeakerId, t);
  const { focusedTrack } = focus;
  const layout = selectPipLayout<CallPeer>(meeting?.self ?? null, remoteParticipants, activeSpeakerId);

  // Attach video to the visible tile.
  useEffect(() => {
    if (!videoRef.current) return;
    if (focusedTrack) {
      videoRef.current.srcObject = new MediaStream([focusedTrack]);
      videoRef.current.play().catch(() => { /* autoplay blocked or already playing */ });
    } else {
      videoRef.current.srcObject = null;
    }
  }, [focusedTrack]);

  // ─── Native browser (video) PiP — the fallback without Document PiP ───────
  // Do NOT touch srcObject here — useHiddenPipStream owns the stream, and
  // swapping in a one-frame stream disqualifies the video from Chrome's
  // auto-PiP heuristic on later tab switches ("works once, then breaks").
  const enterNativePiP = useCallback((auto: boolean): Promise<void> | void => {
    const video = pipVideoRef.current;
    if (!video || pipActiveRef.current) return;
    if (!document.pictureInPictureEnabled) return;
    // Don't double-PiP if the pop-out is already open.
    if (pipWindowRef.current) return;

    // The activation the browser grants (a click, or its auto-PiP action) is
    // consumed by the first relevant call and does NOT survive an await, so
    // play() is fire-and-forget and requestPictureInPicture runs in the same
    // task. The video is kept playing elsewhere, so it is ready by now.
    if (video.paused) video.play().catch(() => {});
    return video.requestPictureInPicture()
      .then(() => {
        pipActiveRef.current = true;
        autoOpenedRef.current = auto;
      })
      .catch((err: unknown) => {
        // NotAllowedError is expected without a recent click (the browser
        // wants activation); log everything else.
        const name = (err as { name?: string } | null)?.name;
        if (name !== 'NotAllowedError') {
          console.error('[MinimizedCall] requestPictureInPicture failed:', err);
        }
      });
  }, []);

  const exitNativePiP = useCallback(() => {
    if (document.pictureInPictureElement && pipActiveRef.current) {
      document.exitPictureInPicture().catch(() => {});
    }
    pipActiveRef.current = false;
    // Re-prime the video so the NEXT tab switch is eligible again: Chrome
    // briefly pauses the off-screen video on PiP exit.
    const video = pipVideoRef.current;
    if (video?.paused) video.play().catch(() => {});
    if (autoPictureInPicture && 'mediaSession' in navigator && isCallLive(statusRef.current)) {
      tryIgnore(() => { navigator.mediaSession.playbackState = 'playing'; });
    }
  }, [autoPictureInPicture]);

  // ─── Document Picture-in-Picture (Chromium 116+) — the pop-out window ─────
  // Returns false when there is no Document PiP to open (the caller falls
  // back to the video PiP).
  const openDocumentPip = useCallback((auto: boolean): boolean => {
    const dpip = getDocumentPip();
    if (!dpip) return false;
    if (pipWindowRef.current) return true;
    // The browser's own pop-out never replaces another app's pop-out window.
    if (auto && dpip.window) return true;

    // requestWindow must be the first thing that runs: the activation it
    // needs (the click, or the browser's auto-PiP action) does not survive
    // an await.
    dpip.requestWindow(POP_OUT_SIZE)
      .then((w) => {
        if (!isCallLive(statusRef.current)) {
          w.close();
          return;
        }
        preparePopOutDocument(w, titleRef.current);
        pipWindowRef.current = w;
        autoOpenedRef.current = auto;
        // Fires however the window closes: its close button, "back to tab",
        // Chrome closing an automatic window, or our own close().
        w.addEventListener('pagehide', () => {
          if (pipWindowRef.current !== w) return;
          pipWindowRef.current = null;
          autoOpenedRef.current = false;
          setPipWindow(null);
          // Also clears the minimized (isPiP) state, else the in-page widget
          // would come back over the full meeting page.
          onPopOutClosedRef.current();
        }, { once: true });
        setPipWindow(w);
      })
      .catch((err: unknown) => {
        const name = (err as { name?: string } | null)?.name;
        if (name !== 'NotAllowedError') {
          console.error('[MinimizedCall] Document PiP failed:', err);
        }
      });
    return true;
  }, []);

  // The pop-out button and the in-call menus: prefer the pop-out window.
  const openPopOut = useCallback(() => {
    if (!openDocumentPip(false)) void enterNativePiP(false);
  }, [openDocumentPip, enterNativePiP]);

  // The browser's automatic picture-in-picture during a live call.
  const openAutoPip = useCallback(() => {
    if (!isCallLive(statusRef.current)) return;
    if (pipWindowRef.current || document.pictureInPictureElement) return;
    if (!openDocumentPip(true)) void enterNativePiP(true);
  }, [openDocumentPip, enterNativePiP]);

  // Back in the tab: close what the browser opened on its own.
  const closeAutoPip = useCallback(() => {
    if (!autoOpenedRef.current) return;
    autoOpenedRef.current = false;
    pipWindowRef.current?.close();
    exitNativePiP();
  }, [exitNativePiP]);

  // Expose the pop-out opener to the call context so the in-meeting 3-dots menu
  // can trigger the out-of-browser PiP window (not just the in-app widget).
  useEffect(() => {
    registerPopOut?.(openPopOut);
  }, [registerPopOut, openPopOut]);

  // Close the pop-out once the call is over (or never got going).
  useEffect(() => {
    if (!live) pipWindowRef.current?.close();
  }, [live]);

  // Close the pop-out if the widget unmounts mid-call.
  useEffect(() => {
    return () => { pipWindowRef.current?.close(); };
  }, []);

  // The hidden video shows the call in a plain video PiP: the person on
  // stage's camera or screen, the pre-warmed camera while joining an instant
  // meeting (an active real-media session Chrome accepts for auto-PiP, handed
  // to RTK on join so the device isn't acquired twice), else the drawn card.
  const pipVideoTrack = pickPipVideoTrack(layout, activeSpeakerId) ?? (status === 'connected' ? null : prewarmedVideoTrack);
  const cardStateRef = useRef<PipCardState>(buildCardState(layout, t, meetingTitle, duration, isMuted, status !== 'connected'));
  useEffect(() => {
    cardStateRef.current = buildCardState(layout, t, meetingTitle, duration, isMuted, status !== 'connected');
  });

  // Without auto-PiP the hidden video only backs the pop-out fallback, so it
  // is fed only during a call.
  useHiddenPipStream(pipVideoRef, pipVideoTrack, cardStateRef, autoPictureInPicture || status === 'connected');

  // The OS media session belongs to one call surface: only the auto-PiP widget
  // claims it (both widgets are mounted in the shell at once).
  const autoActionSupportedRef = useAutoPipAction(openAutoPip, autoPictureInPicture && live);
  useConferencingActions(
    { toggleMute, toggleVideo, onLeave },
    isMuted,
    isVideoOff,
    autoPictureInPicture && status === 'connected',
  );
  useMediaSessionPlaybackState(status, meetingTitle, autoPictureInPicture, appName);

  // Stable refs so the visibility listener registers once per live call.
  const openAutoPipRef = useRef(openAutoPip);
  const closeAutoPipRef = useRef(closeAutoPip);
  const exitNativePipRef = useRef(exitNativePiP);
  useEffect(() => { openAutoPipRef.current = openAutoPip; }, [openAutoPip]);
  useEffect(() => { closeAutoPipRef.current = closeAutoPip; }, [closeAutoPip]);
  useEffect(() => { exitNativePipRef.current = exitNativePiP; }, [exitNativePiP]);

  usePipVisibilityListeners(
    live,
    autoPictureInPicture,
    autoActionSupportedRef,
    pipVideoRef,
    openAutoPipRef,
    closeAutoPipRef,
    exitNativePipRef,
  );

  useGestureMediaSessionPromotion(pipVideoRef, statusRef, autoPictureInPicture, autoPictureInPicturePathPrefix);

  useEffect(() => {
    if (status !== 'connected') exitNativePiP();
  }, [status, exitNativePiP]);

  // ─── Actions ───────────────────────────────────────────────────────────────
  const handleExpand = useCallback(() => {
    // Ignore the click that fires at the end of a drag.
    if (pipDrag.didDragRef.current) return;
    onExpand();
  }, [onExpand, pipDrag.didDragRef]);

  // "Open" in the pop-out: back to the call in the tab, then close the window.
  const handleExpandFromWindow = useCallback(() => {
    onExpand();
    tryIgnore(() => window.focus());
    pipWindowRef.current?.close();
  }, [onExpand]);

  const handleScreenShare = useCallback(() => {
    if (isScreenSharing) stopScreenShare();
    else {
      startScreenShare({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 15 } },
        audio: false,
      }).catch(() => { /* user cancelled */ });
    }
  }, [isScreenSharing, startScreenShare, stopScreenShare]);

  if (shouldShow && !hasAnimatedRef.current) hasAnimatedRef.current = true;
  if (status !== 'connected') hasAnimatedRef.current = false;

  // Hidden video element for native browser PiP — must always be in the DOM.
  //
  // CRITICAL POSITIONING NOTES:
  // - `muted` is REQUIRED for unattended autoplay in Chromium.
  // - The participant tiles in the meeting overlay deliberately do NOT have
  //   `autopictureinpicture`, so this hidden video is the SOLE candidate
  //   Chrome can auto-PiP.
  // - The element must be IN THE VIEWPORT for Chrome's auto-PiP heuristic
  //   to consider it eligible. Chrome prunes `display: none`,
  //   `visibility: hidden` and `opacity: 0` videos, and ones outside the
  //   viewport. So it sits ON-SCREEN at 1×1 px with opacity 0.01 — invisible
  //   to the user, but a real, in-viewport, "playing" video.
  // React 19 doesn't reliably pass the vendor-specific lowercase
  // `autopictureinpicture` attribute through, so set the DOM property (what
  // Chrome reads) and the attribute imperatively.
  const setHiddenPipRef = useCallback((el: HTMLVideoElement | null) => {
    pipVideoRef.current = el;
    if (el) {
      try {
        // Cleared again when auto-PiP is switched off (e.g. during a WeldChat call).
        (el as HTMLVideoElement & { autoPictureInPicture?: boolean }).autoPictureInPicture = autoPictureInPicture;
        if (autoPictureInPicture) el.setAttribute('autopictureinpicture', '');
        else el.removeAttribute('autopictureinpicture');
      } catch { /* property unsupported in this browser — silently degrade */ }
    }
  }, [autoPictureInPicture]);

  const hiddenPipElement = (
    <video
      ref={setHiddenPipRef}
      autoPlay
      muted
      playsInline
      style={{
        position: 'fixed',
        bottom: 0,
        right: 0,
        width: 1,
        height: 1,
        opacity: 0.01,
        pointerEvents: 'none',
        zIndex: -1,
      }}
    />
  );

  const widget = (
    <div
      ref={widgetRef}
      onPointerDown={pipDrag.handlers.onPointerDown}
      onPointerMove={pipDrag.handlers.onPointerMove}
      onPointerUp={pipDrag.handlers.onPointerUp}
      onPointerCancel={pipDrag.handlers.onPointerCancel}
      // Block the browser's native image/text drag so grabbing the avatar (or
      // any image) drags the whole widget instead of starting a ghost-image drag.
      onDragStart={(e) => e.preventDefault()}
      style={pipDrag.style}
      // Out of sight means out of the tab order too — an invisible hangup
      // button must not be reachable from the keyboard.
      inert={!isVisible}
      className={widgetClassName({
        isDragging: pipDrag.isDragging,
        shouldShow: isVisible,
        hasAnimated: hasAnimatedRef.current,
      })}
    >
      <PipVideoArea
        t={t}
        focus={focus}
        isMuted={isMuted}
        videoRef={videoRef}
        onExpand={handleExpand}
        onPopOut={openPopOut}
        onHide={() => setHidden(true)}
      />

      <CallWidgetControls
        t={t}
        variant="widget"
        isMuted={isMuted}
        isVideoOff={isVideoOff}
        isScreenSharing={isScreenSharing}
        handRaised={handRaised}
        onToggleMute={toggleMute}
        onToggleVideo={toggleVideo}
        onScreenShare={handleScreenShare}
        onToggleHandRaise={toggleHandRaise}
        onExpand={handleExpand}
        onCopyJoiningInfo={onCopyJoiningInfo}
        onLeave={onLeave}
      />

      {/* Hidden duration tracker — exposed for screen readers; not shown in this design */}
      <span className="sr-only">{formatDuration(duration)}</span>
    </div>
  );

  return (
    <>
      {hiddenPipElement}
      {playsRemoteAudio && <RemoteAudio remotes={remoteParticipants} />}
      {/* In-page, portal to <body>: the shell's content card is its own
          stacking context, so rendered inline the widget sits under the app
          rail and module sidebar when dragged to a left corner. */}
      {createPortal(widget, document.body)}
      {pipWindow &&
        createPortal(
          <PipCallWindow
            t={t}
            title={meetingTitle}
            duration={duration}
            connecting={status !== 'connected'}
            layout={layout}
            fallbackTrack={status === 'connected' ? null : prewarmedVideoTrack}
            isMuted={isMuted}
            isVideoOff={isVideoOff}
            isScreenSharing={isScreenSharing}
            handRaised={handRaised}
            onToggleMute={toggleMute}
            onToggleVideo={toggleVideo}
            onScreenShare={handleScreenShare}
            onToggleHandRaise={toggleHandRaise}
            onExpand={handleExpandFromWindow}
            onLeave={onLeave}
          />,
          pipWindow.document.body,
        )}
    </>
  );
}
