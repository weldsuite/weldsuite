/**
 * WeldMeet Call Context
 *
 * Global provider for meeting video/audio session state.
 * Adapted from WeldChatCallProvider — uses the same RealtimeKit SDK
 * but with meeting-specific lifecycle (no ringing, join-on-demand, waiting room).
 */

import React, { createContext, useContext, useState, useCallback, useRef, useEffect, useMemo } from 'react';
import type RealtimeKitClient from '@cloudflare/realtimekit';
import type { NoiseSuppressor } from '@weldsuite/df3-noise-suppression';
import { NOISE_SUPPRESSION_ENABLED, installCallNoiseSuppressor, preloadDeepFilter } from '@/lib/noise-suppression';
import { useCallNoiseCancellation } from '@/hooks/use-call-noise-cancellation';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { createWeldmeetRecordingsApi } from '@weldsuite/app-api-client/domains/weldmeet-recordings';
import type { RecordingAiOptionsInput } from '@weldsuite/app-api-client/schemas/weldmeet-recordings';
import { apiUrl } from '@/lib/api/public-env';
import { explainInviteOnly } from '@/lib/weldmeet/invite-only';
import { consumeStartHandoff } from '@/lib/weldmeet/start-handoff';
import { usePathname } from '@/lib/router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { getTranslations } from '@/lib/i18n';
import { useAuth } from '@/lib/auth';
import { weldmeetKeys } from '@/hooks/queries/use-weldmeet-queries';
import { useVirtualBackground, type VirtualBackgroundType } from '@/hooks/use-virtual-background';
import {
  playCallJoinSound,
  playCallLeaveSound,
  playMuteSound,
  playUnmuteSound,
  playCameraToggleSound,
  playScreenShareSound,
  playHandRaiseSound,
  playHandLowerSound,
} from '@/lib/utils/notification-sound';
import { randomSuffix } from '@/lib/random';
import { useRegisterActiveCall } from '@/contexts/active-call-context';
import { rtkParticipantIds, useCallSupersededNotice } from '@/hooks/use-call-superseded-notice';
import { meetingCallLabel } from '@/lib/call-switch-labels';
import { enableMicrophone, isMicrophonePermissionDenied, useLeaveCallGuard, useMicrophoneRecovery, useScreenWakeLock } from '@weldsuite/weldmeet-ui';
import { isLiveKit, videoJoin } from '@/lib/video-provider';

/**
 * Explicitly stop the local camera/mic MediaStreamTracks held by the RTK
 * client. RealtimeKit's `leave()` does not reliably stop the underlying
 * hardware tracks in the browser, so without this the OS camera/mic indicator
 * stays lit after the user leaves the meeting. Each getter can throw when the
 * corresponding media is disabled, so every read is guarded.
 */
/**
 * RealtimeKit's public `Self` type doesn't expose these fields/methods, but
 * the SDK's runtime object does. Used for hardware track cleanup and
 * screen-share quality tuning that has no first-class typed API.
 */
interface RealtimeKitSelfInternal {
  videoTrack?: MediaStreamTrack;
  audioTrack?: MediaStreamTrack;
  rawVideoTrack?: MediaStreamTrack;
  rawAudioTrack?: MediaStreamTrack;
  screenShareTracks?: { video?: MediaStreamTrack; audio?: MediaStreamTrack };
  screenShareEnabled?: boolean;
  updateScreenshareConstraints?: (constraints: {
    width?: { ideal: number };
    height?: { ideal: number };
    frameRate?: { ideal: number };
  }) => Promise<void>;
}

function stopLocalMediaTracks(meeting: RealtimeKitClient | null) {
  if (!meeting) return;
  const self = meeting.self as unknown as RealtimeKitSelfInternal;
  const stop = (read: () => MediaStreamTrack | undefined) => {
    try {
      read()?.stop();
    } catch {
      /* track unavailable or already stopped */
    }
  };
  stop(() => self?.videoTrack);
  stop(() => self?.audioTrack);
  stop(() => self?.rawVideoTrack);
  stop(() => self?.rawAudioTrack);
  stop(() => self?.screenShareTracks?.video);
  stop(() => self?.screenShareTracks?.audio);
}

/**
 * Ends the current task so the browser can paint before heavy work continues.
 * Stopping hardware tracks and RTK's leave() take a few hundred ms; run inside
 * the click handler they hold the Leave button's next frame back (poor INP).
 * Not requestAnimationFrame: the leave can come from the Document PiP window
 * while the main tab is hidden, where rAF never fires.
 */
function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (typeof scheduler?.yield === 'function') return scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** RTK `self.mediaPermissions` values meaning the browser or OS blocks the device. */
function isPermissionBlocked(permission: string | undefined): boolean {
  return permission === 'DENIED' || permission === 'SYSTEM_DENIED';
}

/**
 * Switches the joined meeting to the microphone / camera picked on the pre-join
 * screen. RTK acquires its own tracks on join (its default devices), so the
 * choice is applied right after. Failures are logged and never block the call.
 */
async function applyPreferredDevices(meeting: RealtimeKitClient, ids: PreviewDeviceIds): Promise<void> {
  try {
    const all = (await meeting.self.getAllDevices()) ?? [];
    const current = meeting.self.getCurrentDevices?.();
    const find = (kind: MediaDeviceKind, id: string | undefined, currentId: string | undefined) => {
      if (!id || id === currentId) return undefined;
      return all.find((d) => d.kind === kind && d.deviceId === id);
    };
    // One switch at a time: RTK re-acquires the track for each device change.
    const audio = find('audioinput', ids.audioDeviceId, current?.audio?.deviceId);
    if (audio) await meeting.self.setDevice(audio);
    const video = find('videoinput', ids.videoDeviceId, current?.video?.deviceId);
    if (video) await meeting.self.setDevice(video);
  } catch (err) {
    console.warn('[WeldMeet] applying the pre-join device choice failed:', err);
  }
}

interface CallBroadcastMessage {
  type: string;
  payload: Record<string, unknown>;
}

function readStringPayload(payload: Record<string, unknown> | undefined, key: string): string | null {
  const value = payload?.[key];
  return typeof value === 'string' ? value : null;
}

/** Extracts + parses a `call:host-controls-updated` payload; null when malformed. */
function parseHostControlsUpdate(
  payload: Record<string, unknown> | undefined,
): { meetingId: string; controls: Record<string, unknown> } | null {
  const meetingId = readStringPayload(payload, 'meetingId');
  const json = readStringPayload(payload, 'controlsJson');
  if (!meetingId || !json) return null;
  try {
    return { meetingId, controls: JSON.parse(json) as Record<string, unknown> };
  } catch {
    return null;
  }
}

function pickIdeal(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'ideal' in v && typeof (v as { ideal: unknown }).ideal === 'number') {
    return (v as { ideal: number }).ideal;
  }
  return undefined;
}

/**
 * Applies the resolution/framerate the user picked in the share picker via the
 * SDK-supported updateScreenshareConstraints, retuning the active track in
 * place. Failures are logged and never abort the share.
 */
async function applyScreenShareConstraints(
  self: RealtimeKitSelfInternal,
  constraints?: DisplayMediaStreamOptions,
): Promise<void> {
  const videoConstraints = (constraints?.video && typeof constraints.video === 'object')
    ? (constraints.video as MediaTrackConstraints)
    : undefined;
  const width = pickIdeal(videoConstraints?.width);
  const height = pickIdeal(videoConstraints?.height);
  const frameRate = pickIdeal(videoConstraints?.frameRate);

  if (!width || !height) return;
  try {
    await self.updateScreenshareConstraints?.({
      width: { ideal: width },
      height: { ideal: height },
      ...(frameRate ? { frameRate: { ideal: frameRate } } : {}),
    });
  } catch (err) {
    console.warn('[WeldMeet] updateScreenshareConstraints failed:', err);
  }
}

// ============================================================================
// Types
// ============================================================================

export type MeetingCallStatus = 'idle' | 'preview' | 'connecting' | 'connected' | 'ended';

export type RecordingState = 'IDLE' | 'STARTING' | 'RECORDING' | 'PAUSED' | 'STOPPING';

/** Browser permission state of one pre-join device kind. */
export type PreviewPermission = 'granted' | 'denied' | 'prompt' | 'unknown';

/** Devices the user picked on the pre-join screen, applied once the meeting is joined. */
export interface PreviewDeviceIds {
  audioDeviceId?: string;
  videoDeviceId?: string;
}

/** How long the recorder may stay `STARTING` before we give up and tell the host. */
const RECORDING_START_TIMEOUT_MS = 60_000;

/** One toast for the whole reconnect: "reconnecting" is replaced by "back in the meeting". */
const RECONNECT_TOAST_ID = 'weldmeet-reconnecting';

/** How long a deliberate leave waits for RealtimeKit before telling the backend anyway. */
const RTK_LEAVE_TIMEOUT_MS = 2_000;

/** How long a switch waits for a still-connecting meeting to settle before dropping it. */
const CONNECT_SETTLE_TIMEOUT_MS = 15_000;

export interface CallCaption {
  id: string;
  peerId: string;
  speakerName: string;
  text: string;
  isPartial: boolean;
  at: number;
}

type CallViewMode = 'grid' | 'spotlight' | 'speaker' | 'sidebar';

interface WeldMeetCallState {
  meetingId: string | null;
  sessionId: string | null;
  meetingType: 'video' | 'audio';
  status: MeetingCallStatus;
  isMuted: boolean;
  isVideoOff: boolean;
  /** The browser (or OS) blocks microphone / camera access for this site. */
  micBlocked: boolean;
  cameraBlocked: boolean;
  isScreenSharing: boolean;
  duration: number;
  meeting: RealtimeKitClient | null;
  handRaised: boolean;
  handRaisedParticipants: Set<string>;
  previewStream: MediaStream | null;
  previewAudioEnabled: boolean;
  previewVideoEnabled: boolean;
  /** Pre-join device pickers: what the browser offers + what is selected. */
  previewAudioInputs: MediaDeviceInfo[];
  previewVideoInputs: MediaDeviceInfo[];
  previewAudioDeviceId: string;
  previewVideoDeviceId: string;
  previewAudioPermission: PreviewPermission;
  previewVideoPermission: PreviewPermission;
  isFullscreen: boolean;
  isPiP: boolean;
  /** Pinned participant id (or `<id>-screen` for a pinned screen share).
   *  Held in the context so the pin survives the meeting view remounting when
   *  it moves between the inline page and the fullscreen overlay. */
  pinnedId: string | null;
  viewMode: CallViewMode;
  isOrganizer: boolean;
  meetingTitle: string;
  isRecording: boolean;
  recordingState: RecordingState;
  /** Epoch ms when the host asked the recorder to start; non-null only while
   *  `recordingState === 'STARTING'`. Drives the "Starting… 12s" feedback. */
  recordingStartRequestedAt: number | null;
  backgroundType: VirtualBackgroundType;
  backgroundValue: string | null;
  isBackgroundLoading: boolean;
  /** The microphone menu offers noise cancellation (on in this deployment, not turned off by the host). */
  noiseCancellationAvailable: boolean;
  /** Noise cancellation is on: the user's choice, kept for the next call. */
  noiseCancellation: boolean;
  /** Pre-warmed camera track exposed to the PiP widget so it can render
   *  real media on `/weldmeet/new` before the meeting connects. */
  prewarmedVideoTrack: MediaStreamTrack | null;
  /** Rolling caption buffer (last ~5). Filled from RTK transcription
   *  events; the overlay only renders these when enableCaptions is on. */
  captions: CallCaption[];
}

interface WeldMeetCallActions {
  joinMeeting: (meetingId: string, options?: { meetingType?: 'video' | 'audio'; title?: string; isOrganizer?: boolean; skipPreview?: boolean }) => Promise<void>;
  confirmJoinFromPreview: () => Promise<void>;
  cancelPreview: () => void;
  togglePreviewAudio: () => void;
  togglePreviewVideo: () => void;
  /** Switch the pre-join microphone / camera to another device. */
  changePreviewAudioDevice: (deviceId: string) => Promise<void>;
  changePreviewVideoDevice: (deviceId: string) => Promise<void>;
  leaveMeeting: () => Promise<void>;
  endMeeting: () => Promise<void>;
  toggleMute: () => void;
  toggleVideo: () => void;
  startScreenShare: (constraints?: DisplayMediaStreamOptions) => Promise<void>;
  stopScreenShare: () => void;
  toggleHandRaise: () => void;
  toggleFullscreen: () => void;
  minimizeToPiP: () => void;
  expandFromPiP: () => void;
  /** Pin / unpin a participant (or `<id>-screen`). Toggles off when the same
   *  id is pinned again. */
  togglePin: (id: string) => void;
  /**
   * Opens the out-of-browser Picture-in-Picture window (Document PiP, with a
   * native single-video fallback). The MeetingPiPWidget registers the actual
   * implementation via `registerPopOut`; this lets the in-meeting 3-dots menu
   * trigger it synchronously within the user gesture.
   */
  requestPopOut: () => void;
  /** Internal: the PiP widget registers its pop-out implementation here. */
  registerPopOut: (fn: () => void) => void;
  setViewMode: (mode: CallViewMode) => void;
  /**
   * Start the RealtimeKit recorder. With `aiOptions` (transcript / summary,
   * chosen in the start-recording dialog) they are applied first, which is
   * wallet-gated: a 402 or any other failure there REJECTS and nothing is
   * recorded, so the dialog can show it. Without options it never rejects.
   */
  startRecording: (aiOptions?: RecordingAiOptionsInput) => Promise<void>;
  stopRecording: () => Promise<void>;
  pauseRecording: () => Promise<void>;
  resumeRecording: () => Promise<void>;
  applyBlur: (intensity?: number) => Promise<void>;
  applyImage: (url: string) => Promise<void>;
  removeBackground: () => void;
  setNoiseCancellation: (enabled: boolean) => void;
  /**
   * Idempotent: ensures camera + mic are acquired and bound to the hidden
   * PiP video. Call from inside a user gesture (e.g. the "Start meeting"
   * click) so the gesture activation is what triggers `getUserMedia` —
   * this is what makes Chrome auto-PiP the meeting on the user's NEXT tab
   * switch without first having to click inside the meeting room.
   * Returns once the prewarm has resolved (resolves immediately if already
   * warmed). Never rejects — silently swallows permission errors.
   */
  prewarmMedia: () => Promise<void>;
}

type WeldMeetCallContextValue = WeldMeetCallState & WeldMeetCallActions;

// ============================================================================
// Context
// ============================================================================

const WeldMeetCallContext = createContext<WeldMeetCallContextValue | null>(null);

export function useWeldMeetCall() {
  const ctx = useContext(WeldMeetCallContext);
  if (!ctx) throw new Error('useWeldMeetCall must be used within WeldMeetCallProvider');
  return ctx;
}

export function useWeldMeetCallOptional() {
  return useContext(WeldMeetCallContext);
}

// ============================================================================
// Provider
// ============================================================================

export function WeldMeetCallProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const { getClient } = useAppApiClient();
  const { getToken, userId } = useAuth();
  const queryClient = useQueryClient();
  // The server drops the older connection when this user joins another call or
  // meeting, or the same meeting again elsewhere, and says so just before the kick.
  const supersededNotice = useCallSupersededNotice({
    kind: 'meet',
    userId: userId ?? undefined,
    message: () => getTranslations('weldmeet').inCall.connection.supersededByOtherCall,
  });
  const explainUnexpectedExit = supersededNotice.explainExit;

  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [meetingType, setMeetingType] = useState<'video' | 'audio'>('video');
  const [status, setStatus] = useState<MeetingCallStatus>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [micBlocked, setMicBlocked] = useState(false);
  const [cameraBlocked, setCameraBlocked] = useState(false);
  // Whether the user wants their mic on. Survives a browser-level block so
  // the mic comes back by itself once access is allowed again (TASK-713).
  const micWantedRef = useRef(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [duration, setDuration] = useState(0);
  const [meeting, setMeeting] = useState<RealtimeKitClient | null>(null);
  const [handRaised, setHandRaised] = useState(false);
  const [handRaisedParticipants, setHandRaisedParticipants] = useState<Set<string>>(new Set());
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [previewAudioEnabled, setPreviewAudioEnabled] = useState(true);
  const [previewVideoEnabled, setPreviewVideoEnabled] = useState(true);
  const [previewAudioInputs, setPreviewAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [previewVideoInputs, setPreviewVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [previewAudioDeviceId, setPreviewAudioDeviceId] = useState('');
  const [previewVideoDeviceId, setPreviewVideoDeviceId] = useState('');
  const [previewAudioPermission, setPreviewAudioPermission] = useState<PreviewPermission>('unknown');
  const [previewVideoPermission, setPreviewVideoPermission] = useState<PreviewPermission>('unknown');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPiP, setIsPiP] = useState(false);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<CallViewMode>('grid');
  const [isOrganizer, setIsOrganizer] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingState, setRecordingState] = useState<RecordingState>('IDLE');
  const [recordingStartRequestedAt, setRecordingStartRequestedAt] = useState<number | null>(null);
  const [meetingTitle, setMeetingTitle] = useState('');
  /**
   * Most recent caption entries from RTK transcription. Kept as a small
   * ring buffer (last 5) so the on-screen overlay can show the rolling
   * subtitle. Cleared when the meeting ends.
   */
  const [captions, setCaptions] = useState<CallCaption[]>([]);
  const [prewarmedVideoTrack, setPrewarmedVideoTrack] = useState<MediaStreamTrack | null>(null);
  // SelfMedia from RealtimeKitClient.initMedia — the official "pre-warm camera
  // before init" handle. Passed as `defaults.mediaHandler` to the eventual
  // RealtimeKitClient.init call so RTK reuses our existing tracks instead of
  // acquiring fresh ones (no flicker, no second permission prompt). Held in a
  // ref so the value is read at the moment initMeeting runs without making
  // initMeeting depend on the SelfMedia state.
  const prewarmedMediaRef = useRef<Awaited<ReturnType<typeof RealtimeKitClient.initMedia>> | null>(null);
  const pathname = usePathname();

  // Noise suppression handles (active only when NOISE_SUPPRESSION_ENABLED).
  const suppressorRef = useRef<NoiseSuppressor | null>(null);
  const suppressorRestoreRef = useRef<(() => void) | null>(null);
  const { noiseCancellation, setNoiseCancellation } = useCallNoiseCancellation(suppressorRef);
  // Whether this meeting's microphone runs through the suppressor (the host may turn it off).
  const [noiseCancellationAvailable, setNoiseCancellationAvailable] = useState(false);

  // Auto-apply saved virtual background preference when meeting starts
  const virtualBackground = useVirtualBackground(meeting);

  const durationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const meetingIdRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const authTokenRef = useRef<string | null>(null);
  // Set the moment THIS client initiates leaving ('leave') or ending the meeting
  // for everyone ('end'). The RTK roomLeft handler uses it to tell a local exit
  // apart from the host ending the meeting under us (toast), and to skip the
  // redundant /leave that would follow our own /end.
  const exitIntentRef = useRef<'leave' | 'end' | null>(null);
  /** A deliberate leave is in progress; guards against a double click. */
  const leavingRef = useRef(false);

  // Recording-start bookkeeping. `startPendingRef` is true from the moment THIS
  // client asks the recorder to start until RTK reports RECORDING (success
  // toast), reports another state, the call fails, or the watchdog fires.
  const recordingWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingStartPendingRef = useRef(false);
  const clearRecordingWatchdog = useCallback(() => {
    if (recordingWatchdogRef.current) {
      clearTimeout(recordingWatchdogRef.current);
      recordingWatchdogRef.current = null;
    }
  }, []);

  // Pre-join preview: the stream is mirrored into a ref so device switches can
  // read the live stream, and `previewRunRef` invalidates an in-flight
  // `startPreview` when the preview is cancelled/confirmed before it resolves.
  const previewStreamRef = useRef<MediaStream | null>(null);
  const previewRunRef = useRef(0);
  // Per-kind sequence: only the latest device pick of a kind may update the stream.
  const previewDeviceSeqRef = useRef({ audio: 0, video: 0 });

  // Keep refs in sync
  useEffect(() => { meetingIdRef.current = meetingId; }, [meetingId]);
  useEffect(() => { sessionIdRef.current = sessionId; }, [sessionId]);

  // Keep token fresh during active session
  useEffect(() => {
    if (status === 'idle' || status === 'ended' || status === 'preview') return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const t = await getToken();
        if (!cancelled) authTokenRef.current = t;
      } catch { /* ignore */ }
    };
    void refresh();
    const iv = setInterval(refresh, 30_000);
    return () => { cancelled = true; clearInterval(iv); };
  }, [status, getToken]);

  // ── Camera pre-warm ──────────────────────────────────────────────────────
  // Pre-acquire the camera + mic via RealtimeKitClient.initMedia, from inside
  // the user gesture that starts a meeting (never from a mount effect — see
  // the note below `prewarmMedia`). The returned SelfMedia is later passed to
  // RealtimeKitClient.init as `defaults.mediaHandler`, so RTK reuses these
  // exact tracks when the meeting connects — no flicker, no second permission
  // prompt, and Chrome sees a real getUserMedia stream active on the origin
  // from the moment of the click. That's what makes "click Start an instant
  // meeting → immediate tab switch" produce auto-PiP straight away (Google
  // Meet's pattern), instead of needing the user to first click somewhere
  // inside the meeting room.
  const releasePrewarm = useCallback(() => {
    const m = prewarmedMediaRef.current;
    if (!m) return;
    try {
      // Stop the underlying tracks. We can't always rely on m.disableX() —
      // the public API differs across versions — but stopping the
      // MediaStreamTrack directly always releases the device.
      const v = m.videoTrack as MediaStreamTrack | undefined;
      const a = m.audioTrack as MediaStreamTrack | undefined;
      v?.stop();
      a?.stop();
    } catch { /* ignore */ }
    prewarmedMediaRef.current = null;
    setPrewarmedVideoTrack(null);
  }, []);

  // In-flight prewarm so `prewarmMedia()` is idempotent across concurrent
  // callers (e.g. a click handler firing twice on a double click).
  const prewarmInFlightRef = useRef<Promise<void> | null>(null);

  const prewarmMedia = useCallback(async (): Promise<void> => {
    if (prewarmedMediaRef.current) return;
    if (prewarmInFlightRef.current) return prewarmInFlightRef.current;
    // Skip prewarm when noise suppression is on — the prewarmed SelfMedia
    // tracks are raw and can't be fed through the suppressor (no RTK replace
    // path). Small UX cost: a brief "acquiring mic" at meeting start.
    if (NOISE_SUPPRESSION_ENABLED) return;
    // The pre-warmed media is RealtimeKit's SelfMedia, handed to its init; the
    // LiveKit client acquires its own devices on join.
    if (isLiveKit()) return;

    const promise = import('@cloudflare/realtimekit').then(({ default: RTK }) => RTK.initMedia({ video: true, audio: true }))
      .then((media) => {
        // If the meeting connected while we were acquiring, RTK owns the
        // device — drop ours so we don't double-hold the camera.
        if (prewarmedMediaRef.current) {
          try {
            (media.videoTrack as MediaStreamTrack | undefined)?.stop();
            (media.audioTrack as MediaStreamTrack | undefined)?.stop();
          } catch { /* ignore */ }
          return;
        }
        prewarmedMediaRef.current = media;
        setPrewarmedVideoTrack((media.videoTrack as MediaStreamTrack | undefined) ?? null);
      })
      .catch(() => {
        // Permission denied / no camera — silently fall back to canvas in PiP widget.
      })
      .finally(() => {
        prewarmInFlightRef.current = null;
      });

    prewarmInFlightRef.current = promise;
    return promise;
  }, []);

  // NOTE: there is deliberately no route-mount pre-warm. Merely *rendering* a
  // page — even the /weldmeet/new lobby — is not intent to join a meeting, and
  // acquiring the devices there turned the browser's camera/microphone
  // indicator on for anyone who happened to land on the page. The mic is only
  // ever opened from an explicit user action: the "Start an instant meeting"
  // click handler in /weldmeet/new calls `prewarmMedia()` synchronously inside
  // the gesture (which is also what makes Chrome auto-PiP the meeting on the
  // next tab switch), and `joinMeeting` / `connectToMeeting` acquire media
  // when the user actually enters a room.

  // Release the pre-warm if the user navigates away from any /weldmeet/*
  // route without joining. /weldmeet/$id/room keeps it (initMeeting will
  // consume it via mediaHandler).
  useEffect(() => {
    const inWeldmeet = !!pathname && pathname.startsWith('/weldmeet');
    if (!inWeldmeet) releasePrewarm();
  }, [pathname, releasePrewarm]);

  // Fire-and-forget leave request for tab close
  const fireLeaveRequest = useCallback((mId: string, sId: string) => {
    const url = apiUrl(`/api/meeting-sessions/${sId}/leave`);
    const token = authTokenRef.current;
    if (!token) return;
    // Best effort: a failed leave notification must never block teardown.
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: '{}',
      keepalive: true,
    }).catch(() => {});
  }, []);

  const inMeeting = status === 'connecting' || status === 'connected';
  useScreenWakeLock(inMeeting);

  // Confirm before a reload / tab close drops an active meeting, and notify
  // the backend once the page really goes away.
  useLeaveCallGuard({
    warn: inMeeting,
    onLeave: () => {
      const mId = meetingIdRef.current;
      const sId = sessionIdRef.current;
      if (mId && sId) fireLeaveRequest(mId, sId);
    },
  });

  // Duration timer
  useEffect(() => {
    if (status === 'connected') {
      durationTimerRef.current = setInterval(() => setDuration((d) => d + 1), 1000);
    } else if (durationTimerRef.current) {
      clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
    return () => { if (durationTimerRef.current) clearInterval(durationTimerRef.current); };
  }, [status]);

  // Subscribe to RTK transcription events. RTK only emits these when the
  // joined preset has `permissions.transcriptionEnabled = true` (seeded by
  // packages/core/cloudflare-realtime/src/index.ts). The host-controls toggle
  // `enableCaptions` doesn't gate the *event* — it gates the on-screen
  // rendering downstream in MeetingRoomView. Keeping the subscription
  // unconditional means flipping the host toggle has zero latency.
  useEffect(() => {
    if (!meeting) return;
    const ai = meeting.ai;
    if (!ai?.on) return;
    const onTranscript = (t: {
      id?: string;
      peerId?: string;
      name?: string;
      transcript?: string;
      isPartialTranscript?: boolean;
      date?: Date;
    }) => {
      if (!t?.transcript || !t.peerId) return;
      setCaptions((prev) => {
        const next = [...prev];
        // If we already have a partial caption from the same speaker as the
        // most-recent entry, replace it instead of appending — RTK streams
        // partial deltas as separate events.
        const last = next.at(-1);
        if (last?.isPartial && last.peerId === t.peerId) {
          next[next.length - 1] = {
            ...last,
            text: t.transcript ?? '',
            isPartial: t.isPartialTranscript !== false,
            at: Date.now(),
          };
          return next;
        }
        next.push({
          id: t.id ?? `cap-${Date.now()}-${randomSuffix(4)}`,
          peerId: t.peerId ?? '',
          speakerName: t.name ?? 'Speaker',
          text: t.transcript ?? '',
          isPartial: t.isPartialTranscript !== false,
          at: Date.now(),
        });
        // Keep the ring buffer small.
        return next.length > 5 ? next.slice(-5) : next;
      });
    };
    try { ai.on('transcript', onTranscript); } catch { /* ignore */ }
    return () => {
      try { ai.off?.('transcript', onTranscript); } catch { /* ignore */ }
    };
  }, [meeting]);

  // Mirror the real mic / camera state. isMuted / isVideoOff start from what
  // we *asked* RTK for, but RTK can join with a device off anyway: when the
  // browser blocks the permission, getUserMedia fails and RTK silently joins
  // without that track. Read meeting.self once joined and on every RTK media
  // or permission update, so the control bar never shows a device as on
  // while the self tile shows it off.
  useEffect(() => {
    if (!meeting) return;
    const self = meeting.self;
    const sync = () => {
      setIsMuted(!self.audioEnabled);
      setIsVideoOff(!self.videoEnabled);
      const permissions = self.mediaPermissions;
      setMicBlocked(isPermissionBlocked(permissions?.audio));
      setCameraBlocked(isPermissionBlocked(permissions?.video));
    };
    // A mic turned off while access is allowed (host mute, the participant
    // menu) is a real mute; one lost to a browser block is not, so it comes
    // back. The browser permission is read after the event, because a revoke
    // can end the track before the permission change is reported.
    const onAudioUpdate = () => {
      sync();
      if (self.audioEnabled) {
        micWantedRef.current = true;
        return;
      }
      if (isPermissionBlocked(self.mediaPermissions?.audio)) return;
      void isMicrophonePermissionDenied().then((denied) => {
        if (!denied && !self.audioEnabled) micWantedRef.current = false;
      });
    };
    sync();
    self.on('audioUpdate', onAudioUpdate);
    self.on('videoUpdate', sync);
    self.on('mediaPermissionUpdate', sync);
    return () => {
      self.off('audioUpdate', onAudioUpdate);
      self.off('videoUpdate', sync);
      self.off('mediaPermissionUpdate', sync);
    };
  }, [meeting]);

  // The browser's own permission state catches a block RTK hasn't reported
  // yet (device joined off, never requested) and clears it when the user
  // allows access in site settings mid-call. The initial read only ever
  // *sets* blocked: an OS-level block (RTK SYSTEM_DENIED) still reads as
  // 'granted' here and must not be cleared.
  useEffect(() => {
    if (!meeting) return;
    const query = navigator.permissions?.query?.bind(navigator.permissions);
    if (!query) return;
    let cancelled = false;
    const statuses: PermissionStatus[] = [];
    const watch = (name: 'microphone' | 'camera', setBlocked: (blocked: boolean) => void) => {
      query({ name: name as PermissionName })
        .then((status) => {
          if (cancelled) return;
          if (status.state === 'denied') setBlocked(true);
          status.onchange = () => {
            if (status.state === 'denied') setBlocked(true);
            else if (status.state === 'granted') setBlocked(false);
          };
          statuses.push(status);
        })
        .catch(() => { /* permission name not queryable in this browser */ });
    };
    watch('microphone', setMicBlocked);
    watch('camera', setCameraBlocked);
    return () => {
      cancelled = true;
      for (const status of statuses) status.onchange = null;
    };
  }, [meeting]);

  // Revoking mic access ends the mic track and allowing it again doesn't give
  // RTK a new one, so bring the mic back if the user had it on (TASK-713).
  useMicrophoneRecovery(meeting?.self, {
    isMicWanted: () => micWantedRef.current,
    onLost: () => setIsMuted(true),
    onRestored: ({ enabled }) => {
      setIsMuted(!enabled);
      if (enabled) setMicBlocked(false);
    },
  });

  // Subscribe to hand-raise + host-controls broadcasts from other participants.
  // RealtimeKit's own `participants.broadcastMessage` is reused (no extra
  // worker), so it works for both signed-in users and meeting-portal guests.
  useEffect(() => {
    if (!meeting) return;
    const selfId: string | undefined = meeting.self?.id;
    const onHandBroadcast = (msg: CallBroadcastMessage) => {
      const peerId = readStringPayload(msg.payload, 'peerId');
      if (!peerId) return;
      const raised = msg.type === 'call:hand-raised';
      setHandRaisedParticipants((prev) => {
        const next = new Set(prev);
        if (raised) next.add(peerId);
        else next.delete(peerId);
        return next;
      });
      if (peerId === selfId) return;
      if (raised) playHandRaiseSound();
      else playHandLowerSound();
    };
    const handler = (msg: CallBroadcastMessage) => {
      if (msg.type === 'call:hand-raised' || msg.type === 'call:hand-lowered') {
        onHandBroadcast(msg);
        return;
      }
      if (msg.type !== 'call:host-controls-updated') return;
      const update = parseHostControlsUpdate(msg.payload);
      if (!update) return;
      // Optimistically merge into the cached meeting so the UI re-renders
      // its policy gates immediately. The next refetch will reconcile.
      queryClient.setQueryData(
        weldmeetKeys.meeting(update.meetingId),
        (prev: Record<string, unknown> | null | undefined) => {
          if (!prev) return prev;
          return { ...prev, ...update.controls };
        },
      );
    };
    try {
      meeting.participants.on('broadcastedMessage', handler);
    } catch (err) {
      console.error('[WeldMeet:Call] subscribe broadcastedMessage failed:', err);
    }
    return () => {
      try { meeting.participants.off('broadcastedMessage', handler); } catch { /* ignore */ }
    };
  }, [meeting, queryClient]);

  const cleanup = useCallback(() => {
    toast.dismiss(RECONNECT_TOAST_ID);
    if (meeting) {
      // Stop the local hardware tracks BEFORE leaving — RTK's leave() does not
      // reliably release the camera/mic, so the device indicator would otherwise
      // stay on after the meeting ends.
      stopLocalMediaTracks(meeting);
      // Also reached after the room was already left (a deliberate leave does
      // that first), so a leave() that throws must not abort the teardown.
      Promise.resolve()
        .then(() => meeting.leave())
        .catch(() => { /* ignore */ });
    }
    // Restore getUserMedia first, then dispose the suppressor.
    try { suppressorRestoreRef.current?.(); } catch { /* ignore */ }
    suppressorRestoreRef.current = null;
    const suppressor = suppressorRef.current;
    suppressorRef.current = null;
    if (suppressor) {
      suppressor.dispose().catch((err) => console.warn('[noise] dispose error:', err));
    }
    setNoiseCancellationAvailable(false);
    setMeeting(null);
    setMeetingId(null);
    setSessionId(null);
    setStatus('idle');
    setDuration(0);
    setIsMuted(false);
    setIsVideoOff(false);
    setMicBlocked(false);
    setCameraBlocked(false);
    setIsScreenSharing(false);
    setHandRaised(false);
    setHandRaisedParticipants(new Set());
    setIsPiP(false);
    setPinnedId(null);
    setIsFullscreen(false);
    setIsOrganizer(false);
    setMeetingTitle('');
    setIsRecording(false);
    setRecordingState('IDLE');
    clearRecordingWatchdog();
    recordingStartPendingRef.current = false;
    setRecordingStartRequestedAt(null);
    setCaptions([]);
  }, [meeting, clearRecordingWatchdog]);

  /**
   * The single writer of the preview stream. The ref is updated synchronously
   * (not in an effect), so two device picks in quick succession each read the
   * stream the previous one produced instead of a stale one.
   */
  const commitPreviewStream = useCallback((next: MediaStream | null) => {
    const prev = previewStreamRef.current;
    // Never leave a track running that is no longer part of the stream.
    prev?.getTracks().forEach((t) => {
      if (!next?.getTracks().includes(t)) t.stop();
    });
    previewStreamRef.current = next;
    setPreviewStream(next);
  }, []);

  const stopPreviewStream = useCallback(() => {
    // Anything still acquiring devices must not resurrect a closed preview.
    previewRunRef.current += 1;
    commitPreviewStream(null);
  }, [commitPreviewStream]);

  /** Lists the microphones / cameras the browser currently offers. */
  const refreshPreviewDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      // Before permission the browser returns one nameless entry with an empty
      // id per kind — not a real device the user can choose.
      setPreviewAudioInputs(all.filter((d) => d.kind === 'audioinput' && d.deviceId !== ''));
      setPreviewVideoInputs(all.filter((d) => d.kind === 'videoinput' && d.deviceId !== ''));
    } catch { /* enumerateDevices unavailable */ }
  }, []);

  /**
   * Acquires one device kind on its own. Audio and video are requested
   * SEPARATELY: a combined request fails wholesale when either device is
   * missing or blocked, which used to leave a user with a working mic but no
   * camera with neither. The preferred device is `ideal`, so a device that has
   * since been unplugged falls back to the default instead of failing.
   */
  const acquirePreviewKind = useCallback(async (
    kind: 'audio' | 'video',
    deviceId?: string,
  ): Promise<MediaStream | null> => {
    const setPermission = kind === 'audio' ? setPreviewAudioPermission : setPreviewVideoPermission;
    const constraint: MediaTrackConstraints | true = deviceId ? { deviceId: { ideal: deviceId } } : true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        kind === 'audio' ? { audio: constraint } : { video: constraint },
      );
      setPermission('granted');
      return stream;
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setPermission('denied');
      } else if (name === 'NotFoundError') {
        // Permission is not the problem; there is simply no such device.
        setPermission('granted');
      } else {
        setPermission((prev) => (prev === 'unknown' ? 'prompt' : prev));
      }
      return null;
    }
  }, []);

  const startPreview = useCallback(async (type: 'video' | 'audio', deviceIds?: PreviewDeviceIds) => {
    // Joining is a click away: get the noise suppressor's model in meanwhile.
    preloadDeepFilter();
    const run = ++previewRunRef.current;
    const [audio, video] = await Promise.all([
      acquirePreviewKind('audio', deviceIds?.audioDeviceId),
      acquirePreviewKind('video', deviceIds?.videoDeviceId),
    ]);

    if (run !== previewRunRef.current) {
      // Cancelled or confirmed while the browser was still prompting.
      audio?.getTracks().forEach((t) => t.stop());
      video?.getTracks().forEach((t) => t.stop());
      return;
    }

    const stream = new MediaStream();
    audio?.getAudioTracks().forEach((t) => stream.addTrack(t));
    video?.getVideoTracks().forEach((t) => stream.addTrack(t));

    const wantVideo = type === 'video' && !!video;
    if (!wantVideo) stream.getVideoTracks().forEach((t) => { t.enabled = false; });

    commitPreviewStream(stream.getTracks().length > 0 ? stream : null);
    setPreviewAudioEnabled(!!audio);
    setPreviewVideoEnabled(wantVideo);
    setPreviewAudioDeviceId(stream.getAudioTracks()[0]?.getSettings().deviceId ?? '');
    setPreviewVideoDeviceId(stream.getVideoTracks()[0]?.getSettings().deviceId ?? '');
    // Labels and ids only appear once permission is granted, so list afterwards.
    await refreshPreviewDevices();
  }, [acquirePreviewKind, refreshPreviewDevices, commitPreviewStream]);

  /** Re-acquires ONE kind on the chosen device, leaving the other track running. */
  const changePreviewDevice = useCallback(async (kind: 'audio' | 'video', deviceId: string) => {
    if (!deviceId) return;
    const run = previewRunRef.current;
    // A newer pick of the same kind supersedes this one while it is in flight.
    const seq = ++previewDeviceSeqRef.current[kind];
    const next = await acquirePreviewKind(kind, deviceId);
    if (run !== previewRunRef.current || seq !== previewDeviceSeqRef.current[kind]) {
      // The preview was closed, or a newer device pick won, while the browser
      // was switching devices: this result must not reach the stream.
      next?.getTracks().forEach((t) => t.stop());
      return;
    }
    const track = kind === 'audio' ? next?.getAudioTracks()[0] : next?.getVideoTracks()[0];
    if (!track) {
      next?.getTracks().forEach((t) => t.stop());
      return;
    }

    // Read the live stream only now, after the await: the ref is committed
    // synchronously, so this includes every swap that finished meanwhile.
    const current = previewStreamRef.current;
    const previous = current?.getTracks().find((t) => t.kind === kind);
    // Keep the toggle as the user left it; a device that had no track before
    // (nothing plugged in, now chosen) starts enabled.
    track.enabled = previous ? previous.enabled : true;

    const combined = new MediaStream();
    current?.getTracks().forEach((t) => {
      if (t.kind !== kind) combined.addTrack(t);
    });
    combined.addTrack(track);
    // Stops the replaced track of this kind (it is not in `combined`).
    commitPreviewStream(combined);

    const chosen = track.getSettings().deviceId ?? deviceId;
    if (kind === 'audio') {
      setPreviewAudioDeviceId(chosen);
      if (!previous) setPreviewAudioEnabled(true);
    } else {
      setPreviewVideoDeviceId(chosen);
      if (!previous) setPreviewVideoEnabled(true);
    }
    await refreshPreviewDevices();
  }, [acquirePreviewKind, refreshPreviewDevices, commitPreviewStream]);

  const changePreviewAudioDevice = useCallback(
    (deviceId: string) => changePreviewDevice('audio', deviceId),
    [changePreviewDevice],
  );
  const changePreviewVideoDevice = useCallback(
    (deviceId: string) => changePreviewDevice('video', deviceId),
    [changePreviewDevice],
  );

  // Keep the pickers fresh while the pre-join screen is open: a headset plugged
  // in, or a virtual camera started, shows up without reopening the preview.
  useEffect(() => {
    if (status !== 'preview') return;
    const devices = navigator.mediaDevices;
    if (!devices?.addEventListener) return;
    const onChange = () => { void refreshPreviewDevices(); };
    devices.addEventListener('devicechange', onChange);
    return () => devices.removeEventListener('devicechange', onChange);
  }, [status, refreshPreviewDevices]);

  const initMeeting = useCallback(async (
    authToken: string,
    type: 'video' | 'audio',
    audioOn = true,
    videoOn?: boolean,
    options?: { noiseCancellation?: boolean; deviceIds?: PreviewDeviceIds },
  ) => {
    // Hand off the pre-warmed SelfMedia (if any) to RTK so it reuses the
    // already-running camera/mic tracks instead of re-acquiring the devices.
    // The ref is cleared synchronously: once init() consumes it, RTK owns
    // the tracks and our cleanup must NOT stop them.
    const handler = prewarmedMediaRef.current;
    prewarmedMediaRef.current = null;
    setPrewarmedVideoTrack(null);

    // Host-policy: when meeting.noiseCancellation === false, disable RTK's
    // browser-level noise suppression. Default (true) matches RTK's own
    // default — toggling off requires re-init, so a mid-call host flip only
    // applies to subsequent session joins.
    const noiseSupressionOn = options?.noiseCancellation !== false;

    // Noise suppression path: monkey-patch getUserMedia so the call client's
    // acquisition flows through the suppressor (DeepFilterNet, RNNoise until
    // it has loaded). Drop the prewarmed handler (raw tracks) and turn off the
    // browser NS so we don't double-process. Installed with the mic off too,
    // so unmuting later is suppressed as well.
    const useNoiseSuppression = NOISE_SUPPRESSION_ENABLED && noiseSupressionOn;
    if (useNoiseSuppression) {
      const { suppressor, restore } = installCallNoiseSuppressor(audioOn);
      suppressorRef.current = suppressor;
      suppressorRestoreRef.current = restore;
    }
    setNoiseCancellationAvailable(useNoiseSuppression);

    exitIntentRef.current = null;

    let m: RealtimeKitClient;
    try {
      // The Kubernetes editions run meetings on LiveKit (`lib/video-provider`):
      // the token is a LiveKit one, and the LiveKit client answers to the same
      // client surface. Global (no runtime config) takes the RealtimeKit path.
      const join = videoJoin();
      if (join.provider === 'livekit') {
        // Loaded only here, so Global never fetches livekit-client.
        const { initLiveKitMeeting } = await import('@weldsuite/weldmeet-ui/providers/livekit');
        m = initLiveKitMeeting<RealtimeKitClient>({
          url: join.url,
          token: authToken,
          defaults: { audio: audioOn, video: videoOn ?? (type === 'video') },
          noiseSuppression: useNoiseSuppression ? false : noiseSupressionOn,
        });
      } else {
        const { default: RTK } = await import('@cloudflare/realtimekit');
        m = await RTK.init({
          authToken,
          defaults: {
            audio: audioOn,
            video: videoOn ?? (type === 'video'),
            ...(handler && !useNoiseSuppression ? { mediaHandler: handler } : {}),
            mediaConfiguration: {
              audio: { noiseSupression: useNoiseSuppression ? false : noiseSupressionOn },
            },
          },
        });
      }
    } catch (err) {
      try { suppressorRestoreRef.current?.(); } catch { /* ignore */ }
      suppressorRestoreRef.current = null;
      const sup = suppressorRef.current;
      suppressorRef.current = null;
      sup?.dispose().catch(() => undefined);
      throw err;
    }

    m.self.on('roomJoined', (payload) => {
      setStatus('connected');
      // The SDK got back in by itself after a dropped connection: no join chime.
      if (payload?.reconnected) {
        // An explicit duration: the "reconnecting" toast this replaces never expires.
        toast.success(getTranslations('weldmeet').inCall.connection.reconnected, {
          id: RECONNECT_TOAST_ID,
          duration: 4000,
        });
        return;
      }
      playCallJoinSound();
    });

    m.self.on('roomLeft', ({ state }) => {
      // 'disconnected' is not a leave: the connection dropped and the SDK is
      // already reconnecting (it emits roomJoined { reconnected: true } once
      // back). Leaving here threw people out of the meeting on a short network
      // drop, and their /leave could end the session for everyone else.
      if (state === 'disconnected') {
        toast.loading(getTranslations('weldmeet').inCall.connection.reconnecting, {
          id: RECONNECT_TOAST_ID,
          duration: Infinity,
        });
        return;
      }
      const intent = exitIntentRef.current;
      const mId = meetingIdRef.current;
      const sId = sessionIdRef.current;
      // Our own End-for-all already told the backend; a /leave on top is noise.
      if (mId && sId && intent !== 'end') fireLeaveRequest(mId, sId);
      // 'ended' / 'kicked' without a local leave/end means the host ended the
      // meeting for everyone. RTK reports an individual removal as 'kicked'
      // too, so that case shows the same message. The server also kicks a user
      // who joined another call or meeting; it says so just before, and that
      // explanation wins over the host message.
      if ((state === 'ended' || state === 'kicked') && intent === null) {
        explainUnexpectedExit(
          { sessionId: sId, participantIds: rtkParticipantIds(m) },
          () => toast.info(getTranslations('weldmeet').leaveMenu.hostEnded),
        );
      }
      // The SDK gave up reconnecting; only a fresh join gets the user back in.
      if (state === 'failed' && intent === null) {
        toast.error(getTranslations('weldmeet').inCall.connection.lost);
      }
      cleanup();
    });

    // Track recording state
    m.recording?.on?.('recordingUpdate', (state: RecordingState) => {
      setRecordingState(state);
      setIsRecording(state === 'RECORDING' || state === 'PAUSED');
      // Any report other than "still starting" settles the pending start.
      if (state === 'STARTING') return;
      clearRecordingWatchdog();
      setRecordingStartRequestedAt(null);
      if (!recordingStartPendingRef.current) return;
      recordingStartPendingRef.current = false;
      // Only now is it true: the click merely requested the recording.
      if (state === 'RECORDING') {
        toast.success(getTranslations('weldmeet').inCall.recording.started);
      }
    });

    await m.join();
    setMeeting(m);
    // The device the user picked before joining; RTK started on its defaults.
    if (options?.deviceIds) void applyPreferredDevices(m, options.deviceIds);
    return m;
  }, [cleanup, fireLeaveRequest, clearRecordingWatchdog, explainUnexpectedExit]);

  // ── Actions ──────────────────────────────────────────────────────────────

  const connectToMeeting = useCallback(async (
    mId: string,
    type: 'video' | 'audio',
    audioOn: boolean,
    videoOn: boolean,
    deviceIds?: PreviewDeviceIds,
  ) => {
    setStatus('connecting');

    // Read host-policy from the cached meeting (populated when the user
    // navigated to /weldmeet/$id). Noise cancellation defaults to ON; we
    // only opt-out when the host has explicitly turned it off.
    const cachedMeeting = queryClient.getQueryData(weldmeetKeys.meeting(mId)) as
      | { noiseCancellation?: boolean }
      | null
      | undefined;
    const initOpts = { noiseCancellation: cachedMeeting?.noiseCancellation !== false, deviceIds };

    try {
      // Fast path: if /weldmeet/new just called start-instant for this
      // meeting, the auth token is already available — skip the legacy
      // GET /sessions/active + POST /sessions/:id/join round-trips.
      const handoff = consumeStartHandoff(mId);
      if (handoff) {
        setSessionId(handoff.sessionId);
        await initMeeting(handoff.authToken, type, audioOn, videoOn, initOpts);
        return;
      }

      const client = await getClient();

      // Legacy path: late joiners + page reloads land here.
      let sId: string;
      let activeRes: { data: { id: string; status: string } | null } | undefined;
      try {
        activeRes = await client.get<{ data: { id: string; status: string } | null }>(`/meeting-sessions/active?meetingId=${encodeURIComponent(mId)}`);
      } catch { /* no active session */ }

      const activeSession = activeRes?.data;
      if (activeSession && activeSession.status !== 'ended') {
        sId = activeSession.id;
      } else {
        const startRes = await client.post<{ data: { sessionId: string } }>('/meeting-sessions/start', { meetingId: mId });
        sId = startRes.data?.sessionId;
      }

      if (!sId) throw new Error('Failed to create or find a session');

      setSessionId(sId);

      const joinRes = await client.post<{ data: { authToken: string } }>(`/meeting-sessions/${sId}/join`);
      const authToken = joinRes.data?.authToken;

      if (!authToken) throw new Error('Failed to get auth token');

      await initMeeting(authToken, type, audioOn, videoOn, initOpts);
    } catch (err) {
      if (!explainInviteOnly(err)) console.error('[WeldMeet] Failed to connect to meeting:', err);
      setStatus('idle');
    }
  }, [getClient, initMeeting, queryClient]);

  const joinMeeting = useCallback(async (
    mId: string,
    options?: { meetingType?: 'video' | 'audio'; title?: string; isOrganizer?: boolean; skipPreview?: boolean },
  ) => {
    const type = options?.meetingType ?? 'video';
    setMeetingType(type);
    setMeetingId(mId);
    setMeetingTitle(options?.title ?? '');
    setIsOrganizer(options?.isOrganizer ?? false);

    if (options?.skipPreview) {
      const audioOn = true;
      const videoOn = type === 'video';
      micWantedRef.current = audioOn;
      setIsMuted(!audioOn);
      setIsVideoOff(!videoOn);
      await connectToMeeting(mId, type, audioOn, videoOn);
    } else {
      setStatus('preview');
      await startPreview(type);
    }
  }, [startPreview, connectToMeeting]);

  const confirmJoinFromPreview = useCallback(async () => {
    if (!meetingId) return;
    const audioOn = previewAudioEnabled;
    const videoOn = previewVideoEnabled;
    micWantedRef.current = audioOn;
    setIsMuted(!audioOn);
    setIsVideoOff(!videoOn);
    // Read before the stream is torn down: the devices the user picked.
    const deviceIds: PreviewDeviceIds = {
      audioDeviceId: previewAudioDeviceId || undefined,
      videoDeviceId: previewVideoDeviceId || undefined,
    };
    stopPreviewStream();
    await connectToMeeting(meetingId, meetingType, audioOn, videoOn, deviceIds);
  }, [
    stopPreviewStream,
    previewAudioEnabled,
    previewVideoEnabled,
    previewAudioDeviceId,
    previewVideoDeviceId,
    connectToMeeting,
    meetingId,
    meetingType,
  ]);

  const cancelPreview = useCallback(() => {
    stopPreviewStream();
    setStatus('idle');
    setMeetingId(null);
    setMeetingTitle('');
    setIsOrganizer(false);
  }, [stopPreviewStream]);

  // The pre-join screen only lives on /weldmeet/$id/room. Leaving that route
  // while still previewing (sidebar click, back button, another meeting's
  // link) must release the camera/mic and reset the status, otherwise the next
  // room would find a stale 'preview' and never auto-join. Only 'preview' is
  // cancelled: confirming the join moves the status to 'connecting' first.
  useEffect(() => {
    if (status !== 'preview' || !meetingId) return;
    const onThisRoom = !!pathname && pathname.startsWith(`/weldmeet/${meetingId}/room`);
    if (!onThisRoom) cancelPreview();
  }, [status, meetingId, pathname, cancelPreview]);

  const togglePreviewAudio = useCallback(() => {
    if (previewStream) {
      const audioTrack = previewStream.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setPreviewAudioEnabled(audioTrack.enabled);
      }
    }
  }, [previewStream]);

  const togglePreviewVideo = useCallback(() => {
    if (previewStream) {
      const videoTrack = previewStream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        setPreviewVideoEnabled(videoTrack.enabled);
      }
    }
  }, [previewStream]);

  const leaveMeeting = useCallback(async () => {
    // A second click while this leave is still tearing down is a no-op.
    if (!meetingId || !sessionId || leavingRef.current) return;
    leavingRef.current = true;
    const mId = meetingId;
    const sId = sessionId;
    exitIntentRef.current = 'leave';
    playCallLeaveSound();
    // Refs are cleared first so the roomLeft below does not send its own /leave.
    meetingIdRef.current = null;
    sessionIdRef.current = null;
    try {
      // Let the click paint before the media teardown below.
      await yieldToMain();
      // Leave the room BEFORE telling the backend: it ends the session only once
      // RealtimeKit reports the room empty, which it never does while we are
      // still connected. Bounded, so a dead connection cannot hold up the leave.
      if (meeting) {
        stopLocalMediaTracks(meeting);
        await Promise.race([
          Promise.resolve()
            .then(() => meeting.leave())
            .catch(() => { /* ignore */ }),
          new Promise((resolve) => setTimeout(resolve, RTK_LEAVE_TIMEOUT_MS)),
        ]);
      }
      const client = await getClient();
      try {
        await client.post(`/meeting-sessions/${sId}/leave`);
      } catch { /* best effort */ }
      cleanup();
    } finally {
      leavingRef.current = false;
    }
    void queryClient.invalidateQueries({ queryKey: weldmeetKeys.session(mId) });
    void queryClient.invalidateQueries({ queryKey: weldmeetKeys.meeting(mId) });
  }, [meetingId, sessionId, meeting, getClient, cleanup, queryClient]);

  const endMeetingAction = useCallback(async () => {
    if (!meetingId || !sessionId) return;
    const mId = meetingId;
    const sId = sessionId;
    exitIntentRef.current = 'end';
    playCallLeaveSound();
    const client = await getClient();
    try {
      await client.post(`/meeting-sessions/${sId}/end`);
    } catch {
      // Local teardown still proceeds, but tell the host the others may still
      // be in the session, and at least record our own leave.
      toast.error(getTranslations('weldmeet').leaveMenu.endFailed);
      fireLeaveRequest(mId, sId);
    }
    meetingIdRef.current = null;
    sessionIdRef.current = null;
    cleanup();
    void queryClient.invalidateQueries({ queryKey: weldmeetKeys.session(mId) });
    void queryClient.invalidateQueries({ queryKey: weldmeetKeys.meeting(mId) });
  }, [meetingId, sessionId, getClient, cleanup, queryClient, fireLeaveRequest]);

  // ── Single active call ───────────────────────────────────────────────────
  // While the meeting is live (connecting or connected; the pre-join preview is
  // not) it is registered with the coordinator, so joining another meeting or a
  // WeldChat call can ask to leave it first.
  const statusRef = useRef(status);
  useEffect(() => { statusRef.current = status; }, [status]);
  const meetingClientRef = useRef(meeting);
  useEffect(() => { meetingClientRef.current = meeting; }, [meeting]);
  const meetingTitleRef = useRef(meetingTitle);
  useEffect(() => { meetingTitleRef.current = meetingTitle; }, [meetingTitle]);
  const leaveMeetingRef = useRef(leaveMeeting);
  leaveMeetingRef.current = leaveMeeting;
  const cleanupRef = useRef(cleanup);
  cleanupRef.current = cleanup;
  const settleWaitersRef = useRef<Array<() => void>>([]);

  // A meeting that is still connecting has no session or RealtimeKit room to
  // leave yet: this wakes whoever is waiting for it to get there (or to fail).
  useEffect(() => {
    if (status === 'connecting' || (status === 'connected' && !meeting)) return;
    for (const wake of settleWaitersRef.current.splice(0)) wake();
  }, [status, meeting]);

  /** Leaves this meeting for a switch. Never ends it for the others. */
  const leaveForSwitch = useCallback(async () => {
    const stillConnecting = () =>
      statusRef.current === 'connecting' || (statusRef.current === 'connected' && !meetingClientRef.current);
    if (stillConnecting()) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, CONNECT_SETTLE_TIMEOUT_MS);
        settleWaitersRef.current.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (meetingIdRef.current && sessionIdRef.current) {
      await leaveMeetingRef.current();
    } else if (statusRef.current !== 'idle') {
      // No session: the request for it never came back. Drop what is left.
      cleanupRef.current();
    }
  }, []);

  const isMeetingLive = (status === 'connecting' || status === 'connected') && !!meetingId;
  useRegisterActiveCall(
    'meet',
    isMeetingLive
      ? {
          id: meetingId,
          label: () => meetingCallLabel(meetingTitleRef.current, 'current'),
          leave: leaveForSwitch,
        }
      : null,
  );

  const toggleMute = useCallback(async () => {
    if (!meeting) return;
    if (meeting.self.audioEnabled) {
      micWantedRef.current = false;
      meeting.self.disableAudio().catch((err) => {
        console.error('[WeldMeet] disableAudio failed:', err);
      });
      setIsMuted(true);
      playMuteSound();
      return;
    }
    micWantedRef.current = true;
    // Re-acquires the mic when its track ended (access revoked and allowed
    // again), where a plain enableAudio() would leave it off (TASK-713).
    const { enabled, blocked } = await enableMicrophone(meeting.self);
    setIsMuted(!enabled);
    if (blocked) setMicBlocked(true);
    else if (enabled) setMicBlocked(false);
    if (enabled) playUnmuteSound();
  }, [meeting]);

  const toggleVideo = useCallback(async () => {
    if (!meeting) {
      console.warn('[WeldMeet] toggleVideo called with no meeting');
      return;
    }
    const wasEnabled = meeting.self.videoEnabled;
    console.log('[WeldMeet] toggleVideo: wasEnabled=', wasEnabled);

    if (wasEnabled) {
      try {
        await meeting.self.disableVideo();
        setIsVideoOff(true);
        playCameraToggleSound();
      } catch (err) {
        console.error('[WeldMeet] disableVideo failed:', err);
      }
      return;
    }

    // Turning the camera ON. Two cases:
    //
    // (1) Permission has never been granted for this origin. Chrome returns
    //     an empty device list from enumerateDevices and RTK's enableVideo()
    //     silently no-ops (no fresh getUserMedia call → no permission prompt
    //     → user thinks the button is broken).
    //
    // (2) Permission is granted and a device was acquired but the cached
    //     handle is now stale (OBS Virtual Camera took over the OS device,
    //     USB cam unplugged, etc.) — RTK reuses the dead handle.
    //
    // Strategy: always start by calling navigator.mediaDevices.getUserMedia
    // directly. On case (1) this triggers the prompt. On case (2) it forces
    // the browser to surface a NotReadableError we can react to. Either way
    // we then release the test stream and hand off to RTK, which will call
    // its own getUserMedia (now succeeding with the granted permission).
    try {
      console.log('[WeldMeet] toggleVideo: requesting getUserMedia to ensure permission');
      const probe = await navigator.mediaDevices.getUserMedia({ video: true });
      probe.getTracks().forEach((t) => t.stop());
      console.log('[WeldMeet] toggleVideo: getUserMedia probe succeeded, releasing test stream');
    } catch (permErr) {
      console.error('[WeldMeet] camera permission denied or no camera available:', permErr);
      if (permErr instanceof DOMException && permErr.name === 'NotAllowedError') setCameraBlocked(true);
      return;
    }

    // Now the device list will include real entries with labels.
    try {
      const all = await meeting.self.getAllDevices();
      const videos = (all ?? []).filter((d) => d.kind === 'videoinput');
      console.log('[WeldMeet] toggleVideo: available video inputs=', videos.map((v) => v.label || v.deviceId));

      const current = meeting.self.getCurrentDevices?.();
      const currentId = current?.video?.deviceId;
      const target = (currentId && videos.find((v) => v.deviceId === currentId)) || videos[0];
      if (target) {
        console.log('[WeldMeet] toggleVideo: setting device=', target.label || target.deviceId);
        try {
          await meeting.self.setDevice(target);
        } catch (err) {
          console.warn('[WeldMeet] setDevice failed, continuing to enableVideo anyway:', err);
        }
      }

      await meeting.self.enableVideo();
      const nowEnabled = meeting.self.videoEnabled;
      console.log('[WeldMeet] toggleVideo: enableVideo resolved, videoEnabled now=', nowEnabled);
      setIsVideoOff(!nowEnabled);
      if (nowEnabled) playCameraToggleSound();
    } catch (err) {
      console.error('[WeldMeet] enableVideo failed:', err);
    }
  }, [meeting]);

  const startScreenShare = useCallback(async (constraints?: DisplayMediaStreamOptions) => {
    if (!meeting) return;
    try {
      // RTK's enableScreenShare() takes no arguments — it calls getDisplayMedia
      // internally. To apply the resolution/framerate the user picked in the
      // controls bar we use updateScreenshareConstraints, which is the SDK's
      // supported way to retune the active share. We apply it after enabling
      // so the active track is reconfigured in place.
      await meeting.self.enableScreenShare();

      const self = meeting.self as unknown as RealtimeKitSelfInternal;

      // RTK's enableScreenShare() SWALLOWS the getDisplayMedia rejection when the
      // user cancels the browser's screen picker (empty internal catch), so the
      // promise resolves normally but with NO active screen-share track — and the
      // NotAllowedError/AbortError catch below never fires. Detect the no-track
      // case and bail, otherwise the toolbar button sticks in the "Stop sharing"
      // state and the screen-share chime plays for a share that never started.
      if (!self.screenShareEnabled) {
        setIsScreenSharing(false);
        return;
      }

      await applyScreenShareConstraints(self, constraints);

      // Bias the encoder for spatial sharpness. Per WeldMeet UX policy
      // (quality > smoothness > delay), 'detail' tells the browser to
      // preserve spatial quality — sharp text, fine UI — even if it has to
      // drop frame rate to do so. The alternative 'motion' optimizes for
      // smooth movement at the cost of sharpness, which produces a mushy
      // image on typical screen share content (docs, code, dashboards).
      try {
        const track = self.screenShareTracks?.video;
        if (track && 'contentHint' in track) {
          track.contentHint = 'detail';
        }
      } catch { /* ignore */ }

      // Listen for the user stopping the share via the browser's native
      // "Stop sharing" bar (or OS indicator). The RTK SDK fires a
      // screenShareUpdate event with { screenShareEnabled: false } in that case;
      // mirror it back into React state so the button label stays accurate.
      const onScreenShareUpdate = (update: { screenShareEnabled: boolean }) => {
        if (!update?.screenShareEnabled) {
          setIsScreenSharing(false);
          meeting.self.off('screenShareUpdate', onScreenShareUpdate);
        }
      };
      meeting.self.on('screenShareUpdate', onScreenShareUpdate);

      setIsScreenSharing(true);
      playScreenShareSound();
    } catch (err) {
      // NotAllowedError / AbortError = user cancelled the picker — not an error.
      const name = err instanceof Error ? err.name : undefined;
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        console.error('[WeldMeet] startScreenShare failed:', err);
      }
    }
  }, [meeting]);

  const stopScreenShare = useCallback(() => {
    if (!meeting) return;
    meeting.self.disableScreenShare().catch((err) => {
      console.error('[WeldMeet] stopScreenShare failed:', err);
    });
    setIsScreenSharing(false);
    playScreenShareSound();
  }, [meeting]);

  const toggleHandRaise = useCallback(() => {
    if (!meeting) return;
    const selfPeerId: string | undefined = meeting.self?.id;
    if (!selfPeerId) return;
    const newState = !handRaised;
    setHandRaised(newState);
    setHandRaisedParticipants((prev) => {
      const next = new Set(prev);
      if (newState) next.add(selfPeerId); else next.delete(selfPeerId);
      return next;
    });
    Promise.resolve()
      .then(() =>
        meeting.participants.broadcastMessage(
          newState ? 'call:hand-raised' : 'call:hand-lowered',
          { peerId: selfPeerId },
        ),
      )
      .catch((err: unknown) => {
        console.error('[WeldMeet:Call] broadcast hand-raise failed:', err);
      });
    if (newState) playHandRaiseSound(); else playHandLowerSound();
  }, [meeting, handRaised]);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => !prev);
    setIsPiP(false);
  }, []);

  const minimizeToPiP = useCallback(() => {
    setIsPiP(true);
    setIsFullscreen(false);
  }, []);

  // Pop-out (Document PiP) is implemented inside MeetingPiPWidget (it owns the
  // popup window + portal). The widget registers its opener here so the
  // in-meeting 3-dots menu can invoke it. Ref-backed + a stable wrapper so the
  // call chain (3-dots click → requestPopOut → openPopOut → requestWindow) stays
  // synchronous and keeps the user-activation Document PiP requires.
  const popOutRef = useRef<() => void>(() => {});
  const registerPopOut = useCallback((fn: () => void) => {
    popOutRef.current = fn;
  }, []);
  const requestPopOut = useCallback(() => {
    popOutRef.current();
  }, []);

  const expandFromPiP = useCallback(() => {
    setIsPiP(false);
  }, []);

  const togglePin = useCallback((id: string) => {
    setPinnedId((prev) => (prev === id ? null : id));
  }, []);

  const startRecording = useCallback(async (aiOptions?: RecordingAiOptionsInput) => {
    if (!meeting) return;
    // Optimistic state so the UI shows a "Starting…" spinner immediately —
    // RTK provisions the recorder server-side and can take a few seconds before
    // its `recordingUpdate` event arrives. The event reconciles the real state;
    // on failure we fall back to IDLE.
    setRecordingState('STARTING');
    setRecordingStartRequestedAt(Date.now());
    recordingStartPendingRef.current = true;
    const abandonStart = () => {
      clearRecordingWatchdog();
      recordingStartPendingRef.current = false;
      setRecordingStartRequestedAt(null);
      setRecordingState('IDLE');
    };

    // Transcript / summary choice goes first: it checks the wallet (402) and
    // switches them on for the live RealtimeKit meeting. If it fails we have not
    // started recording, and the caller shows why.
    const preparedSessionId = sessionIdRef.current;
    if (aiOptions && preparedSessionId) {
      try {
        const client = await getClient();
        await createWeldmeetRecordingsApi(client).setAiOptions(preparedSessionId, aiOptions);
      } catch (e) {
        abandonStart();
        throw e;
      }
    }

    // Watchdog: RTK provisions the recorder server-side and normally reports
    // within seconds. If it never does, the host would stare at "Starting…"
    // forever, so after a minute reset and say so. Any `recordingUpdate` (or a
    // failure below) clears it first.
    clearRecordingWatchdog();
    recordingWatchdogRef.current = setTimeout(() => {
      recordingWatchdogRef.current = null;
      if (!recordingStartPendingRef.current) return;
      recordingStartPendingRef.current = false;
      setRecordingStartRequestedAt(null);
      setRecordingState((prev) => (prev === 'STARTING' ? 'IDLE' : prev));
      toast.error(getTranslations('weldmeet').inCall.recording.startTimedOut);
    }, RECORDING_START_TIMEOUT_MS);

    try {
      await meeting.recording.start();
      // Notify backend
      const mId = meetingIdRef.current;
      const sId = sessionIdRef.current;
      if (mId && sId) {
        const client = await getClient();
        await client.post(`/meeting-sessions/${sId}/recording/start`).catch(() => {});
      }
    } catch (e) {
      console.error('[WeldMeetCall] Failed to start recording:', e);
      abandonStart();
      toast.error(getTranslations('weldmeet').inCall.recording.startFailed);
    }
  }, [meeting, getClient, clearRecordingWatchdog]);

  const stopRecording = useCallback(async () => {
    if (!meeting) return;
    setRecordingState('STOPPING');
    try {
      await meeting.recording.stop();
      // Tell the backend the recorder stopped. The file itself is saved from
      // RealtimeKit's recording webhook, so there is no URL to pick up here.
      const mId = meetingIdRef.current;
      const sId = sessionIdRef.current;
      if (mId && sId) {
        const client = await getClient();
        await client.post(`/meeting-sessions/${sId}/recording/stop`).catch(() => {});
      }
    } catch (e) {
      console.error('[WeldMeetCall] Failed to stop recording:', e);
      // Stop failed — recording is likely still running; restore that state.
      setRecordingState('RECORDING');
    }
  }, [meeting, getClient]);

  const pauseRecording = useCallback(async () => {
    if (!meeting) return;
    try {
      await meeting.recording.pause();
    } catch (e) {
      console.error('[WeldMeetCall] Failed to pause recording:', e);
    }
  }, [meeting]);

  const resumeRecording = useCallback(async () => {
    if (!meeting) return;
    try {
      await meeting.recording.resume();
    } catch (e) {
      console.error('[WeldMeetCall] Failed to resume recording:', e);
    }
  }, [meeting]);

  const value = useMemo<WeldMeetCallContextValue>(
    () => ({
      meetingId,
      sessionId,
      meetingType,
      status,
      isMuted,
      isVideoOff,
      micBlocked,
      cameraBlocked,
      isScreenSharing,
      duration,
      meeting,
      handRaised,
      handRaisedParticipants,
      previewStream,
      previewAudioEnabled,
      previewVideoEnabled,
      previewAudioInputs,
      previewVideoInputs,
      previewAudioDeviceId,
      previewVideoDeviceId,
      previewAudioPermission,
      previewVideoPermission,
      isFullscreen,
      isPiP,
      pinnedId,
      viewMode,
      isOrganizer,
      meetingTitle,
      isRecording,
      recordingState,
      recordingStartRequestedAt,
      backgroundType: virtualBackground.backgroundType,
      backgroundValue: virtualBackground.backgroundValue,
      isBackgroundLoading: virtualBackground.isLoading,
      noiseCancellationAvailable,
      noiseCancellation,
      prewarmedVideoTrack,
      captions,
      joinMeeting,
      confirmJoinFromPreview,
      cancelPreview,
      togglePreviewAudio,
      togglePreviewVideo,
      changePreviewAudioDevice,
      changePreviewVideoDevice,
      leaveMeeting,
      endMeeting: endMeetingAction,
      toggleMute,
      toggleVideo,
      startScreenShare,
      stopScreenShare,
      toggleHandRaise,
      toggleFullscreen,
      minimizeToPiP,
      expandFromPiP,
      togglePin,
      requestPopOut,
      registerPopOut,
      setViewMode,
      startRecording,
      stopRecording,
      pauseRecording,
      resumeRecording,
      applyBlur: virtualBackground.applyBlur,
      applyImage: virtualBackground.applyImage,
      removeBackground: virtualBackground.removeBackground,
      setNoiseCancellation,
      prewarmMedia,
    }),
    [
      meetingId,
      sessionId,
      meetingType,
      status,
      isMuted,
      isVideoOff,
      micBlocked,
      cameraBlocked,
      isScreenSharing,
      duration,
      meeting,
      handRaised,
      handRaisedParticipants,
      previewStream,
      previewAudioEnabled,
      previewVideoEnabled,
      previewAudioInputs,
      previewVideoInputs,
      previewAudioDeviceId,
      previewVideoDeviceId,
      previewAudioPermission,
      previewVideoPermission,
      isFullscreen,
      isPiP,
      pinnedId,
      viewMode,
      isOrganizer,
      meetingTitle,
      isRecording,
      recordingState,
      recordingStartRequestedAt,
      virtualBackground.backgroundType,
      virtualBackground.backgroundValue,
      virtualBackground.isLoading,
      noiseCancellationAvailable,
      noiseCancellation,
      prewarmedVideoTrack,
      captions,
      joinMeeting,
      confirmJoinFromPreview,
      cancelPreview,
      togglePreviewAudio,
      togglePreviewVideo,
      changePreviewAudioDevice,
      changePreviewVideoDevice,
      leaveMeeting,
      endMeetingAction,
      toggleMute,
      toggleVideo,
      startScreenShare,
      stopScreenShare,
      toggleHandRaise,
      toggleFullscreen,
      minimizeToPiP,
      expandFromPiP,
      togglePin,
      requestPopOut,
      registerPopOut,
      setViewMode,
      startRecording,
      stopRecording,
      pauseRecording,
      resumeRecording,
      virtualBackground.applyBlur,
      virtualBackground.applyImage,
      virtualBackground.removeBackground,
      setNoiseCancellation,
      prewarmMedia,
    ],
  );

  // NOTE: do NOT wrap children in <RealtimeKitProvider> here. The provider's
  // implementation renders `value ? children : fallback` — wrapping the app
  // shell would white-screen every page when `meeting` is null (the common
  // case). The provider should be mounted locally inside meeting-overlay /
  // meeting room components where `meeting` is guaranteed non-null. Until
  // those components adopt it, downstream code keeps using
  // `useWeldMeetCall().meeting`.
  return (
    <WeldMeetCallContext.Provider value={value}>
      {children}
    </WeldMeetCallContext.Provider>
  );
}
