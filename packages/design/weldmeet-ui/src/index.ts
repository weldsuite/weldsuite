// Shared types
export type {
  ViewMode,
  RecordingState,
  MeetingRoomViewProps,
  LeaveLabels,
  RecordingLabels,
  HeaderLabels,
  MeetingClient,
  MeetingPeer,
  WaitlistedPeer,
  NoiseCancellationControl,
} from './types';

// Labels: one provider fills every built-in string, number and plural.
export {
  MeetLabelsProvider,
  useMeetLabels,
  useMeetLocale,
  DEFAULT_MEET_LABELS,
  DEFAULT_MEET_LOCALE,
  formatMeetNumber,
  pluralLabel,
  withLabelOverrides,
  type MeetLabels,
  type MeetPluralForms,
} from './providers/meet-labels-provider';

// Chat
export {
  SharedMeetingChatPanel,
  type SharedMeetingChatPanelProps,
  type ChatMessage,
  type ChatMessageAttachment,
  type ChatParticipant,
  type PinnedMessage,
} from './components/meeting-chat-panel';
export {
  MeetingChatNotification,
  type MeetingChatNotificationProps,
} from './components/meeting-chat-notification';

// Components
export { ParticipantTile, ScreenShareTile, useIsSpeaking, type ParticipantTileProps, type ScreenShareTileProps } from './components/participant-tile';
export { getPersonTheme, getInitialsColor, getInitials, getPeerColorSeed, PERSON_THEMES, type PersonTheme } from './lib/person-theme';
export { getRealPicture } from './lib/avatar-picture';
export { PersonAvatar, type PersonAvatarProps } from './components/person-avatar';
export { ParticipantContextMenu, type ParticipantContextMenuProps } from './components/participant-context-menu';
export { CallControlsBar, type CallControlsBarProps, type CallControlsDeviceSource } from './components/call-controls-bar';
export {
  CALL_CONTROLS_BAR_CLASSES,
  CallTooltip,
  IconHighlight,
  OFF_STATE_CLASSES,
  DISABLED_CONTROL_CLASSES,
  type HighlightTone,
} from './components/call-control-primitives';
export {
  PermissionHelp,
  DEFAULT_PERMISSION_HELP_LABELS,
  type PermissionHelpLabels,
  type PermissionKind,
} from './components/permission-help';
export { MeetingRoomView } from './components/meeting-room-view';
export { MeetingHeader } from './components/meeting-header';
export { MeetingRightPanel, MeetingSidePanel, type RightPanelKind } from './components/meeting-right-panel';
export { MeetingToolsPanel, toolTitle, type MeetingToolsPanelProps } from './components/meeting-tools-panel';
export { ShareLinkCard } from './components/share-link-card';

// Meeting tools (timer, polls, Q&A, breakout rooms, transcript, translation, live stream)
export { DEFAULT_MEETING_TOOLS_LABELS, type MeetingToolsLabels } from './tools/labels';
export {
  useMeetingToolsController,
  type MeetingToolKey,
  type MeetingToolsController,
} from './tools/use-meeting-tools-controller';
export { useBreakoutParticipants } from './tools/use-meeting-tools';
// The tools announce a new poll, a question, a finished timer or a room change
// with a toast. Host apps without a toaster of their own mount this one.
export { Toaster as MeetingToaster } from 'sonner';
export { InvitePopover, type InvitePopoverProps } from './components/invite-popover';
export {
  PreviewView,
  PreviewDeviceControls,
  DEFAULT_PREVIEW_VIEW_LABELS,
  type PreviewViewProps,
  type PreviewDeviceControlsProps,
  type PreviewViewLabels,
  type PreviewPermission,
} from './components/preview-view';
export { ConnectingView } from './components/connecting-view';
export {
  ConnectionIndicator,
  DEFAULT_CONNECTION_INDICATOR_LABELS,
  type ConnectionIndicatorLabels,
  type ConnectionIndicatorProps,
} from './components/connection-indicator';
export {
  useConnectionQuality,
  scoreLevel,
  summarizeConnection,
  type ConnectionLevel,
  type ConnectionQuality,
} from './hooks/use-connection-quality';
export { PeoplePanel, type PeoplePanelProps } from './components/people-panel';
export { PeopleEntityListPanel, type PeopleEntityListPanelProps } from './components/people-entity-list-panel';

// EntityList — re-exported so platform consumers (via the platform-side shim)
// and the shared people-entity-list-panel both pull from one source of truth.
export { EntityList, FilterPills, EmptyStateIllustration } from './components/entity-list';
export type {
  ColumnDef,
  HeaderColumn,
  FilterConfig,
  FilterOption,
  ActiveFilter,
  GroupConfig,
  RowHandlers,
  EntityListProps,
  FilterPillsProps,
  SortState,
} from './components/entity-list';
export { AdmitGuestsPill, type AdmitGuestsPillProps } from './components/admit-guests-pill';
export { HostControlsPanel, type HostControlsPanelProps, type HostControlsValue } from './components/host-controls-panel';
export { BackgroundEffectsPanel, type BackgroundEffectsPanelProps } from './components/background-effects-panel';
export { ParticipantNameTag, type ParticipantNameTagProps } from './components/participant-name-tag';
export { ParticipantAvatar, type ParticipantAvatarProps } from './components/participant-avatar';

// Hooks
export {
  useVirtualBackground,
  useVirtualBackgroundPreference,
  getStoredBackgroundPreference,
  type VirtualBackgroundType,
  type VirtualBackgroundPreference,
} from './hooks/use-virtual-background';
export { useMicrophoneRecovery, type UseMicrophoneRecoveryOptions } from './hooks/use-microphone-recovery';
export { useScreenWakeLock } from './hooks/use-screen-wake-lock';
export { releaseLeaveCallGuards, useLeaveCallGuard, type UseLeaveCallGuardOptions } from './hooks/use-leave-call-guard';
export {
  useSpeakerOutput,
  useSpeakerDevices,
  setSpeakerDeviceId,
  refreshSpeakerDevices,
  isSpeakerSelectionSupported,
} from './hooks/use-speaker-output';

// Microphone
export {
  enableMicrophone,
  isMicrophonePermissionDenied,
  type EnableMicrophoneResult,
  type MicrophoneSelf,
} from './lib/microphone';

// Video provider (RealtimeKit on Global, LiveKit on the Kubernetes editions).
// The LiveKit client itself is `@weldsuite/weldmeet-ui/providers/livekit`,
// imported lazily so Global never loads it.
export {
  parseVideoProvider,
  videoJoinTarget,
  type VideoJoinTarget,
  type VideoProvider,
} from './providers/video-provider';
