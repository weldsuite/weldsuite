import type { ReactNode } from 'react';
import type RealtimeKitClient from '@cloudflare/realtimekit';
import type { PermissionHelpLabels } from './components/permission-help';
import type { MeetingToolsLabels } from './tools/labels';

export type ViewMode = 'grid' | 'spotlight' | 'speaker' | 'sidebar';
export type RecordingState = 'IDLE' | 'STARTING' | 'RECORDING' | 'PAUSED' | 'STOPPING';

/** The RealtimeKit meeting handle. Owned by the host app, passed down as a prop. */
export type MeetingClient = RealtimeKitClient;

/** Noise cancellation on the local microphone, switched from the microphone menu. */
export interface NoiseCancellationControl {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  /** The item's text ("Noise cancellation"); the library holds no translations. */
  label: string;
}

/**
 * The participant surface this package renders against.
 *
 * Deliberately structural rather than `RTKParticipant`, because host apps pass
 * three different shapes into the same tiles and rows:
 *   - `RTKParticipant` — a joined remote peer (has the moderation actions)
 *   - `RTKSelf`        — the local peer, via `meeting.self` (no moderation actions)
 *   - a synthetic "ringing" placeholder for a callee who hasn't picked up yet,
 *     injected by WeldChat's outgoing-call view (no media tracks at all)
 *
 * Everything only some of those provide is optional, so the components have to
 * check before reaching for it.
 */
export interface MeetingPeer {
  id: string;
  userId?: string;
  name?: string;
  picture?: string;
  customParticipantId?: string;
  isHost?: boolean;

  audioEnabled: boolean;
  videoEnabled: boolean;
  screenShareEnabled?: boolean;
  audioTrack?: MediaStreamTrack | null;
  videoTrack?: MediaStreamTrack | null;
  screenShareTracks?: {
    audio?: MediaStreamTrack | null;
    video?: MediaStreamTrack | null;
  };

  /** Set only on the synthetic outgoing-call placeholder tiles. */
  ringing?: boolean;
  ringingLabel?: string;

  /** Remote-peer only — absent on `RTKSelf` and on ringing placeholders. */
  pin?: () => Promise<void>;
  unpin?: () => Promise<void>;
  kick?: () => Promise<void>;
  disableAudio?: () => Promise<void>;
  disableVideo?: () => Promise<void>;
  isPinned?: boolean;
}

/**
 * A peer sitting in the waiting room. RealtimeKit withholds the media tracks
 * until the guest is admitted, so these never carry audio/video.
 */
export type WaitlistedPeer = Omit<
  MeetingPeer,
  'audioTrack' | 'videoTrack' | 'screenShareTracks'
>;

/**
 * Props for the shared MeetingRoomView. Pure presentational — no Clerk, no
 * workspace context, no query hooks. Everything flows in from the host app.
 */
/** Overrides for the call bar's leave button / menu; the rest comes from `MeetLabels.leave`. */
export interface LeaveLabels {
  /** Tooltip / aria label of the leave button. */
  leave?: string;
  /** Menu item that only leaves (the session continues for others). */
  leaveMeeting?: string;
  /** Destructive menu item that ends the session for everyone. */
  endForAll?: string;
}

/** Overrides for the recording feedback; the rest comes from `MeetLabels.recording`. */
export interface RecordingLabels {
  /** Short inline label in the header while the recorder spins up. Default "Starting…". */
  starting?: string;
  /** Header tooltip while the recorder spins up. Default "Recording is starting". */
  startingHint?: string;
  /** Meeting-tools row title while the recorder spins up. Default "Starting recording…". */
  startingTool?: string;
  /** Meeting-tools row description while busy. Default "Please wait…". */
  pleaseWait?: string;
  /** Header badge while recording. Default "Recording". */
  active?: string;
  /** Header badge while the recording is paused. Default "Recording paused". */
  paused?: string;
}

/** Overrides for the header's panel buttons; the rest comes from `MeetLabels.header`. */
export interface HeaderLabels {
  /** Meeting details button. Default "Details". */
  details?: string;
  /** People button. Default "People". */
  people?: string;
  /** Chat button. Default "Chat". */
  chat?: string;
  /** Meeting tools button. Default "Tools". */
  tools?: string;
  /** Minimize button (shown when the host passes `onMinimize`). Default "Minimize". */
  minimize?: string;
  /** Heading of the call timer in the Meeting details panel. Default "Duration". */
  duration?: string;
}

export interface MeetingRoomViewProps {
  // ── Meeting identity / metadata ────────────────────────────────────────────
  meetingId: string;
  meetingTitle: string;
  /** When provided, the People panel shows the join code chip + invite popover at the top. */
  joinCode?: string;
  /** Public share URL (built by the host app — uses VITE_/NEXT_PUBLIC_ env vars). */
  shareUrl?: string;
  /** Description shown in the "Meeting details" right panel. */
  description?: string;
  /** Scheduled start time shown in details panel (ISO string). */
  scheduledStart?: string | null;

  // ── RTK / live meeting client ──────────────────────────────────────────────
  meeting: MeetingClient | null;
  participants: MeetingPeer[];
  waitlistedCount?: number;

  // ── Self state ────────────────────────────────────────────────────────────
  isMuted: boolean;
  isVideoOff: boolean;
  /** The browser blocks microphone / camera access for this site. */
  micBlocked?: boolean;
  cameraBlocked?: boolean;
  /** Copy for the blocked-permission help. The `MeetLabelsProvider`'s when omitted. */
  permissionHelpLabels?: PermissionHelpLabels;
  isScreenSharing: boolean;
  handRaised: boolean;
  /** Set of peer ids (participant.id) whose hand is currently raised. Includes self when handRaised is true. */
  handRaisedParticipants?: Set<string>;
  duration: number;
  isOrganizer: boolean;
  viewMode: ViewMode;
  isFullscreen?: boolean;

  // ── Self actions ──────────────────────────────────────────────────────────
  toggleMute: () => void;
  toggleVideo: () => void;
  startScreenShare: (constraints?: DisplayMediaStreamOptions) => Promise<void>;
  stopScreenShare: () => void;
  toggleHandRaise: () => void;
  setViewMode: (mode: ViewMode) => void;
  onLeave: () => void;
  /**
   * Optional host-only "end the meeting for everyone" action. When provided the
   * leave button becomes a menu: "Leave meeting" (`onLeave`) + "End meeting for
   * all" (this). When omitted the leave button is a single action, as before.
   */
  onEndForAll?: () => void;
  /** Overrides for the leave-button labels (the `MeetLabelsProvider`'s when omitted). */
  leaveLabels?: LeaveLabels;
  onToggleFullscreen?: () => void;
  onPictureInPicture?: () => void;
  /**
   * Shrinks the call to the host's minimized call widget while it carries on.
   * When set, the header shows a Minimize button next to its panel buttons.
   */
  onMinimize?: () => void;
  /** Borderless icon buttons in the header on every screen size (as on a phone). */
  iconHeaderButtons?: boolean;

  // ── Title editing (omit to disable) ───────────────────────────────────────
  onRenameMeeting?: (newTitle: string) => void;

  // ── Recording (organizer-only — omit to hide) ─────────────────────────────
  isRecording?: boolean;
  recordingState?: RecordingState;
  startRecording?: () => void;
  stopRecording?: () => void;
  pauseRecording?: () => void;
  resumeRecording?: () => void;
  /**
   * Show the recording controls in the CallControlsBar overflow menu. Defaults
   * to true. Set false to keep recording out of the controls bar while still
   * surfacing it in the Meeting tools panel (the platform weldmeet experience).
   */
  showControlBarRecording?: boolean;
  /**
   * Whole seconds since the host asked for the recording to start, while the
   * recorder is still `STARTING`. Shown next to the "Starting…" feedback so a
   * slow start reads as progress rather than a hang. Omit to hide.
   */
  recordingStartElapsedSeconds?: number;
  /** Copy for the recording-start feedback. The `MeetLabelsProvider`'s when omitted. */
  recordingLabels?: RecordingLabels;
  /** Copy for the header's panel buttons. The `MeetLabelsProvider`'s when omitted. */
  headerLabels?: HeaderLabels;

  // ── Background effects (omit to hide) ─────────────────────────────────────
  onToggleEffects?: () => void;
  effectsOpen?: boolean;
  /** Slot — host app renders its BackgroundEffectsPanel here (always portaled). */
  backgroundEffectsSlot?: ReactNode;

  /** The microphone menu's noise cancellation switch (omit to hide). */
  noiseCancellation?: NoiseCancellationControl;

  // ── Chat (omit to hide chat button) ───────────────────────────────────────
  /**
   * Render prop — receives the internal showChat state and a close callback.
   * Lets the host app render its chat panel with the correct open state while
   * MeetingRoomView still coordinates right-panel ⇄ chat-panel transitions.
   * When omitted, the chat button is hidden.
   */
  chatPanelSlot?: (args: { isOpen: boolean; onClose: () => void; onOpen: () => void; notificationHost: HTMLElement | null; skipTransition: boolean }) => ReactNode;
  showChatButton?: boolean;

  // ── Right-panel features (each omit to hide button) ───────────────────────
  showInfoButton?: boolean;
  showPeopleButton?: boolean;
  showHostControlsButton?: boolean;
  /** Show the wrench/Tools button in the header that opens the Meeting tools panel. */
  showToolsButton?: boolean;
  /**
   * Copy for the meeting tools (timer, polls, Q&A, breakout rooms, transcript,
   * translation, live stream). The `MeetLabelsProvider`'s when omitted.
   */
  toolsLabels?: MeetingToolsLabels;

  // ── People panel slot (replaces built-in PeoplePanel — host can render
  // its own, e.g. with workspace member data) ─────────────────────────────
  peoplePanelSlot?: ReactNode;

  // ── Host controls panel slot ──────────────────────────────────────────────
  hostControlsSlot?: ReactNode;

  /**
   * Rolling caption buffer from RTK transcription. Rendered as a bottom-of-
   * frame subtitle when `hostControls.enableCaptions === true`. Omit to hide.
   */
  captions?: Array<{
    id: string;
    peerId: string;
    speakerName: string;
    text: string;
    isPartial: boolean;
    at: number;
  }>;

  // ── Host-control policy — gates which controls render for non-organizers ──
  /**
   * Active host-control policy. When `hostManagement` is true, certain buttons
   * (screen share, hand raise, virtual backgrounds, etc.) are hidden or
   * disabled for non-organizers. Omit on the meeting-portal preview / when no
   * meeting policy is loaded — the controls will then render permissively.
   */
  hostControls?: {
    hostManagement: boolean;
    allowScreenShare: boolean;
    allowMicrophone: boolean;
    allowVideo: boolean;
    allowHandRaise: boolean;
    allowReactions: boolean;
    allowAnnotations: boolean;
    allowVirtualBackgrounds: boolean;
    allowParticipantRecord: boolean;
    enableCaptions?: boolean;
  };

  // ── Invite (workspace member list) — slot for the popover content ─────────
  /** Replaces built-in invite popover (which only shows the share-URL). */
  invitePopoverSlot?: ReactNode;

  // ── Add-people dialog (rendered inside the floating ShareLinkCard) ────────
  /** Slot — when omitted the "Add people" button on the share-link card is hidden. */
  addPeopleDialogContent?: ReactNode;

  // ── Camera-off color seed for the SELF tile (omit to use participant.id) ──
  /**
   * Optional stable seed used to derive the local participant's camera-off
   * color theme. Pass the same seed used on the host app's pre-join preview
   * so the avatar color stays identical across preview → in-meeting.
   */
  selfColorSeed?: string;

  // ── Per-participant click-to-open-details (omit to disable) ───────────────
  /**
   * When provided, clicking a participant tile (or "View profile" in its
   * context menu) invokes this callback. The platform uses it to open a
   * side sheet showing the linked CRM contact / team-member details.
   */
  onClickParticipantDetails?: (participant: MeetingPeer) => void;

  // ── Host "Remove from call" (omit to fall back to `participant.kick()`) ───
  /**
   * Called instead of the peer's own `kick()` when the host picks "Remove from
   * call" on a tile. The platform uses it to also record the removal
   * server-side so a removed guest cannot rejoin. The meeting portal and mobile
   * omit it and keep the plain RTK kick.
   */
  onRemoveParticipant?: (participant: MeetingPeer) => void | Promise<void>;

  // ── Connection quality ────────────────────────────────────────────────────
  /** Rendered next to the title in the header, e.g. a `ConnectionIndicator`. */
  headerStatusSlot?: ReactNode;
  /**
   * People whose audio or video reaches you poorly (peer ids, as
   * `participant.id`) get a warning icon on their tile; `label` is its tooltip.
   * See `useConnectionQuality().poorPeerIds`.
   */
  poorConnectionPeers?: { peerIds: ReadonlySet<string>; label: string };

  // ── Host-app right-edge reservation (fullscreen only) ─────────────────────
  /**
   * Pixels reserved on the right edge of the fullscreen meeting wrapper so a
   * host-app side panel (e.g. platform object-panel) sits next to the meeting
   * instead of overlaying it. Omit / pass 0 when no panel is open. Only
   * applied in fullscreen mode — inline meeting views are sized by the parent
   * layout already.
   */
  rightReservation?: number;

  // ── External-panel coordination ───────────────────────────────────────────
  /**
   * When `true`, the host app has its own side panel open (e.g. WeldAgent
   * drawer). The meeting view will instantly close any of its internal panels
   * (chat, info, people, settings) without animation so only one panel is
   * visible at a time.
   */
  externalPanelOpen?: boolean;
  /**
   * Called whenever the user opens an internal meeting panel (chat, info,
   * people, settings). The host app should use this to close its own external
   * panel so only one panel is active.
   */
  onActivatePanel?: () => void;
  /**
   * Fired whenever an internal panel (chat, info, people, settings) opens or
   * closes. The host app uses this to publish the state globally so that other
   * drawers (e.g. WeldAgent) can skip their slide-in animation when the user
   * switches directly from a meeting panel.
   */
  onInternalPanelChange?: (anyOpen: boolean) => void;

  // ── Controlled pin (optional) ─────────────────────────────────────────────
  /**
   * Pinned participant id (or `<participantId>-screen` for a pinned screen
   * share). When provided together with `onTogglePin`, pinning is *controlled*
   * by the host app so the pin survives a remount of this component — e.g. the
   * platform moving the meeting between its inline page view and the global
   * fullscreen overlay (two different mount points). Omit BOTH to fall back to
   * the component's internal pin state.
   */
  pinnedId?: string | null;
  /** Toggle handler for the controlled pin; see `pinnedId`. */
  onTogglePin?: (id: string) => void;
}
