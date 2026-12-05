// i18n-ignore-file: the English defaults `MeetLabelsProvider` falls back to; the platform's are in `weldmeet.ts`.
/**
 * Every piece of text the meeting UI renders on its own. Like `@weldsuite/ui`,
 * this package holds no translations: a host app passes its translated labels
 * once through `MeetLabelsProvider` (see `../providers/meet-labels-provider`),
 * grouped per component. Without a provider these English defaults apply, and
 * a component that also takes the same text as a prop prefers the prop.
 *
 * `{name}` style placeholders are filled in with `formatLabel`; counted text is
 * a `MeetPluralForms` object picked with `pluralLabel`.
 */
import { DEFAULT_MEETING_TOOLS_LABELS, type MeetingToolsLabels } from '../tools/labels';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** The Intl locale used when the host app passes none. */
export const DEFAULT_MEET_LOCALE = 'en-US';

/** CLDR plural forms of one counted text. `{count}` is replaced by the number. */
export interface MeetPluralForms {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

/** Formats a number for display in `locale`, falling back to plain digits for a bad tag. */
export function formatMeetNumber(locale: string, value: number, options?: Intl.NumberFormatOptions): string {
  try {
    return new Intl.NumberFormat(locale, options).format(value);
  } catch {
    return String(value);
  }
}

/** Picks the plural form of `count` for `locale` (Intl.PluralRules) and fills in `{count}`. */
export function pluralLabel(locale: string, count: number, forms: MeetPluralForms): string {
  let category: Intl.LDMLPluralRule = 'other';
  try {
    category = new Intl.PluralRules(locale).select(count);
  } catch {
    /* invalid locale: `other` */
  }
  const template = forms[category] ?? forms.other;
  return template.replace(/\{count\}/g, formatMeetNumber(locale, count));
}

/** `base` with every defined value of `overrides` on top (an `undefined` override keeps the base). */
export function withLabelOverrides<T extends object>(base: T, overrides?: Partial<T> | null): T {
  if (!overrides) return base;
  const merged = { ...base };
  for (const key of Object.keys(overrides) as Array<keyof T>) {
    const value = overrides[key];
    if (value !== undefined) merged[key] = value as T[keyof T];
  }
  return merged;
}

// ─── Labels that components also take as props ───────────────────────────────

type Browser = 'chromium' | 'firefox' | 'safari' | 'other';

/**
 * Copy for the "access blocked" help. Step strings may contain `{device}`,
 * replaced with `microphoneDevice` / `cameraDevice`, the device name exactly
 * as the browser's site-settings panel shows it in the user's language.
 */
export interface PermissionHelpLabels {
  microphoneTitle: string;
  cameraTitle: string;
  microphoneDescription: string;
  cameraDescription: string;
  /** Tooltip + aria-label of the blocked mic button. */
  microphoneBlockedAction: string;
  /** Tooltip + aria-label of the blocked camera button. */
  cameraBlockedAction: string;
  microphoneDevice: string;
  cameraDevice: string;
  steps: Record<Browser, readonly string[]>;
}

export const DEFAULT_PERMISSION_HELP_LABELS: PermissionHelpLabels = {
  microphoneTitle: 'Microphone access blocked',
  cameraTitle: 'Camera access blocked',
  microphoneDescription: 'Your browser is blocking microphone access for this site. To fix it:',
  cameraDescription: 'Your browser is blocking camera access for this site. To fix it:',
  microphoneBlockedAction: 'Microphone access blocked — click for help',
  cameraBlockedAction: 'Camera access blocked — click for help',
  microphoneDevice: 'Microphone',
  cameraDevice: 'Camera',
  steps: {
    chromium: [
      'Click the lock or tune icon on the left side of the address bar.',
      'Find "{device}" and switch it to "Allow".',
      'Reload this page.',
    ],
    firefox: [
      'Click the lock icon in the address bar.',
      'Remove the "Blocked" entry for {device}.',
      'Reload this page.',
    ],
    safari: [
      'Open Safari → Settings for This Website…',
      'Set "{device}" to "Allow".',
      'Reload this page.',
    ],
    other: [
      "Open your browser's site settings for this page.",
      'Allow access to "{device}".',
      'Reload this page.',
    ],
  },
};

/** Copy for the pre-join screen (`PreviewView`). */
export interface PreviewViewLabels {
  /** Heading when the meeting has no title. */
  defaultTitle: string;
  subtitle: string;
  cancel: string;
  join: string;
  turnOnMicrophone: string;
  turnOffMicrophone: string;
  turnOnCamera: string;
  turnOffCamera: string;
  /** Header of the microphone device menu. */
  microphone: string;
  /** Header of the camera device menu. */
  camera: string;
  /** Prefix for a device the browser gives no label for (before permission). */
  microphoneFallback: string;
  cameraFallback: string;
  noMicrophones: string;
  noCameras: string;
  permissionRequired: string;
  /** Empty state: both devices are blocked by the browser. */
  blockedTitle: string;
  blockedDescription: string;
  blockedHint: string;
}

export const DEFAULT_PREVIEW_VIEW_LABELS: PreviewViewLabels = {
  defaultTitle: 'Join Meeting',
  subtitle: 'Check your audio and video before joining',
  cancel: 'Cancel',
  join: 'Join Meeting',
  turnOnMicrophone: 'Turn on microphone',
  turnOffMicrophone: 'Turn off microphone',
  turnOnCamera: 'Turn on camera',
  turnOffCamera: 'Turn off camera',
  microphone: 'Microphone',
  camera: 'Camera',
  microphoneFallback: 'Microphone',
  cameraFallback: 'Camera',
  noMicrophones: 'No microphones detected',
  noCameras: 'No cameras detected',
  permissionRequired: 'Permission required.',
  blockedTitle: 'Camera and microphone are blocked',
  blockedDescription:
    "You can still join, but others won't see or hear you until you allow access for this site.",
  blockedHint: 'Use the blocked buttons below to see how to allow access.',
};

/** Copy for the signal-bars `ConnectionIndicator`. */
export interface ConnectionIndicatorLabels {
  /** Tooltip heading, e.g. "Connection". */
  connection: string;
  good: string;
  fair: string;
  poor: string;
  reconnecting: string;
  offline: string;
  /** Before the first score arrives, e.g. "Checking connection…". */
  unknown: string;
  /** Packet-loss line in the tooltip; `{value}` is replaced by the percentage. */
  packetLoss: string;
}

export const DEFAULT_CONNECTION_INDICATOR_LABELS: ConnectionIndicatorLabels = {
  connection: 'Connection',
  good: 'Good',
  fair: 'Unstable',
  poor: 'Poor',
  reconnecting: 'Reconnecting…',
  offline: 'Offline',
  unknown: 'Checking connection…',
  packetLoss: 'Packet loss {value}%',
};

/** The call bar's leave button and its menu. */
export interface MeetLeaveLabels {
  /** Tooltip / aria label of the leave button. */
  leave: string;
  /** Menu item that only leaves (the session continues for others). */
  leaveMeeting: string;
  /** Destructive menu item that ends the session for everyone. */
  endForAll: string;
}

/** The recorder's state: header badge, menus, the Record tool row and toasts. */
export interface MeetRecordingLabels {
  /** Short inline label in the header while the recorder spins up. */
  starting: string;
  /** Header tooltip while the recorder spins up. */
  startingHint: string;
  /** Meeting-tools row title while the recorder spins up. */
  startingTool: string;
  /** Meeting-tools row description while busy. */
  pleaseWait: string;
  /** Meeting-tools row description while the recorder starts, `{elapsed}` ("12s"). */
  pleaseWaitElapsed: string;
  /** Header badge while recording. */
  active: string;
  /** Header badge while the recording is paused. */
  paused: string;
  /** Meeting-tools row title while the recorder stops. */
  stoppingTool: string;
  /** Meeting-tools row title when nothing is recorded. */
  recordTool: string;
  /** Meeting-tools row description when nothing is recorded. */
  recordDescription: string;
  /** Meeting-tools row description while recording. */
  inProgress: string;
  /** Section heading of the More-options menu. */
  section: string;
  start: string;
  stop: string;
  pause: string;
  resume: string;
  pausedToast: string;
  resumedToast: string;
  stoppedToast: string;
}

/** The header's panel buttons and title. */
export interface MeetHeaderLabels {
  details: string;
  people: string;
  chat: string;
  tools: string;
  /** Minimize button (shown when the host passes `onMinimize`). */
  minimize: string;
  /** Heading of the call timer in the Meeting details panel. */
  duration: string;
  /** Tooltip of the Details button. */
  detailsTitle: string;
  /** Tooltip of the Tools button. */
  toolsTitle: string;
  /** Tooltip of an editable title. */
  renameHint: string;
  /** Accessible name of the title field while renaming. */
  titleInput: string;
}

// ─── Labels per component ────────────────────────────────────────────────────

/** Ids of the stock background images (their names are labels). */
export type BackgroundImageId =
  | 'modernOffice' | 'bookshelf' | 'workspace' | 'minimalist' | 'conference' | 'library' | 'loft'
  | 'meetingRoom' | 'coWorking' | 'glassOffice' | 'startup' | 'cornerOffice' | 'whiteboard' | 'lounge'
  | 'brickWall' | 'penthouse'
  | 'mountains' | 'beach' | 'forest' | 'lake' | 'sunset' | 'aurora' | 'waterfall' | 'desert' | 'ocean'
  | 'cherryBlossom' | 'rainforest' | 'lavender' | 'snowyPeaks' | 'autumn' | 'starrySky' | 'tropical'
  | 'livingRoom' | 'fireplace' | 'coffeeShop' | 'kitchen' | 'readingNook' | 'cabin' | 'sunroom'
  | 'balcony' | 'bedroom' | 'bookshelfWall' | 'gardenPatio' | 'candleRoom' | 'diningRoom'
  | 'plantCorner' | 'rustic' | 'windowSeat'
  | 'newYork' | 'tokyo' | 'london' | 'paris' | 'dubai' | 'sanFrancisco' | 'singapore' | 'amsterdam'
  | 'hongKong' | 'sydney' | 'barcelona' | 'chicago'
  | 'gradient' | 'neon' | 'pastel' | 'geometric' | 'marble' | 'waves' | 'bokeh' | 'smoke'
  | 'watercolor' | 'darkTexture' | 'holographic' | 'minimalLines';

export type BackgroundGalleryId = 'professional' | 'nature' | 'cozy' | 'city' | 'abstract';

export type EmojiCategoryId =
  | 'recent' | 'smileys' | 'gestures' | 'hearts' | 'animals' | 'food' | 'activities' | 'travel'
  | 'objects' | 'flags';

/** Screen-share quality presets of the call bar. */
export type ScreenResolutionId = 'fhd30' | 'qhd30' | 'uhd30' | 'fhd60' | 'hd30';

export interface MeetLabels {
  /** Words several components share. */
  common: {
    you: string;
    participant: string;
    guest: string;
    /** Tooltip of the green "in the call" presence dot. */
    inCall: string;
    /** Tooltip of a person you can open, `{name}`. */
    viewPerson: string;
    admit: string;
    deny: string;
    admitAll: string;
    admitAllCount: string;
    microphone: string;
    camera: string;
    speaker: string;
    copied: string;
    /** A device the browser gives no name for: `{device}` and the start of its `{id}`. */
    unnamedDevice: string;
  };
  leave: MeetLeaveLabels;
  recording: MeetRecordingLabels;
  header: MeetHeaderLabels;
  /** `CallControlsBar` and its phone More sheet. */
  controls: {
    turnOnMicrophone: string;
    turnOffMicrophone: string;
    turnOnCamera: string;
    turnOffCamera: string;
    microphoneOptions: string;
    cameraOptions: string;
    shareScreen: string;
    stopSharingScreen: string;
    screenShareOptions: string;
    audio: string;
    shareSystemAudio: string;
    quality: string;
    resolutions: Record<ScreenResolutionId, string>;
    raiseHand: string;
    lowerHand: string;
    moreOptions: string;
    backgroundEffects: string;
    layout: string;
    layouts: { grid: string; spotlight: string; speaker: string; sidebar: string };
    fullscreen: string;
    exitFullscreen: string;
    pictureInPicture: string;
    hostControls: string;
    meetingDetails: string;
    meetingTools: string;
  };
  permissionHelp: PermissionHelpLabels;
  preview: PreviewViewLabels;
  connection: ConnectionIndicatorLabels;
  tools: MeetingToolsLabels;
  /** `SharedMeetingChatPanel`. */
  chat: {
    title: string;
    close: string;
    unpin: string;
    loading: string;
    emptyTitle: string;
    emptyDescription: string;
    loadOlder: string;
    reply: string;
    addReaction: string;
    pinMessage: string;
    unpinMessage: string;
    moreActions: string;
    copyText: string;
    deleteMessage: string;
    /** After the author's own name. */
    youSuffix: string;
    messageCopied: string;
    messagePinned: string;
    messageUnpinned: string;
    bold: string;
    italic: string;
    underline: string;
    strikethrough: string;
    bulletList: string;
    numberedList: string;
    placeholder: string;
    /** Accessible name of the composer, `{name}`. */
    messageAs: string;
    addAttachment: string;
    removeAttachment: string;
    emoji: string;
    mention: string;
    formatting: string;
    send: string;
    mentionSearch: string;
    noMentions: string;
  };
  chatNotification: {
    dismiss: string;
  };
  emojiPicker: {
    search: string;
    empty: string;
    categories: Record<EmojiCategoryId, string>;
  };
  /** `PeopleEntityListPanel`. */
  peopleList: {
    youHost: string;
    status: string;
    inThisCall: string;
    waitingToJoin: string;
    on: string;
    off: string;
    microphoneOn: string;
    microphoneOff: string;
    cameraOn: string;
    cameraOff: string;
    none: string;
    groupBy: string;
    search: string;
    addPeople: string;
    emptyTitle: string;
    emptyDescription: string;
    noResultsTitle: string;
    noResultsDescription: string;
  };
  /** `PeoplePanel`. */
  peoplePanel: {
    copyLink: string;
    search: string;
    waitingCount: string;
    inCallCount: string;
    hostSuffix: string;
  };
  /** `AdmitGuestsPill`. */
  admitGuests: {
    title: string;
    dismiss: string;
    isWaiting: string;
    denyEntry: string;
    othersWaiting: MeetPluralForms;
  };
  /** `HostControlsPanel`. */
  hostControls: {
    hostManagement: string;
    hostManagementDescription: string;
    participantPermissions: string;
    shareScreen: string;
    microphone: string;
    microphoneDescription: string;
    video: string;
    videoDescription: string;
    raiseHand: string;
    reactions: string;
    virtualBackgrounds: string;
    recording: string;
    autoRecord: string;
    autoRecordDescription: string;
    participantRecord: string;
    participantRecordDescription: string;
    liveCaptions: string;
    liveCaptionsDescription: string;
    meetingAccess: string;
    waitingRoom: string;
    waitingRoomDescription: string;
    hostMustJoinFirst: string;
  };
  /** `BackgroundEffectsPanel`. */
  effects: {
    title: string;
    close: string;
    blurAndPersonal: string;
    none: string;
    light: string;
    strong: string;
    upload: string;
    galleries: Record<BackgroundGalleryId, string>;
    images: Record<BackgroundImageId, string>;
  };
  /** `ParticipantContextMenu`. */
  participantMenu: {
    mute: string;
    unmute: string;
    turnOnCamera: string;
    turnOffCamera: string;
    volume: string;
    muteForMe: string;
    unmuteForMe: string;
    pin: string;
    unpin: string;
    spotlight: string;
    sendMessage: string;
    viewProfile: string;
    leaveCall: string;
    muteForEveryone: string;
    turnOffVideo: string;
    removeFromCall: string;
  };
  /** `ParticipantTile` and `ScreenShareTile`. */
  tile: {
    unpin: string;
    moreOptions: string;
    youArePresenting: string;
    /** Someone else's shared screen, `{name}`. */
    screenOf: string;
    resetZoom: string;
    muteSharedAudio: string;
    unmuteSharedAudio: string;
    audioMuted: string;
    audioOn: string;
  };
  /** `MeetingRightPanel` and its Meeting details. */
  rightPanel: {
    titles: { info: string; people: string; settings: string; tools: string };
    close: string;
    hostControlsUnavailable: string;
    copyJoinInfo: string;
    joinInfoTitle: string;
    join: string;
    meetingId: string;
    description: string;
    participants: string;
    inThisCall: MeetPluralForms;
    /** The scheduled start: `{weekday}`, `{date}` and `{time}`. */
    scheduledAt: string;
  };
  /** `ShareLinkCard`. */
  shareLink: {
    title: string;
    description: string;
    dismiss: string;
    copyLink: string;
    addPeople: string;
  };
  /** `MeetingRoomView`'s grid. */
  roomView: {
    /** Badge on the last tile when more people are in the call than fit. */
    others: MeetPluralForms;
  };
  invite: {
    invitePeople: string;
  };
  connecting: {
    connecting: string;
  };
  /** `EntityList`. */
  entityList: {
    search: string;
    rowActions: string;
    edit: string;
    duplicate: string;
    delete: string;
    loading: string;
    loadError: string;
    loadErrorHint: string;
    clearFilter: string;
  };
  /** `FilterPills`. */
  filterPills: {
    filter: string;
    selectCondition: string;
    operators: {
      contains: string;
      notContains: string;
      is: string;
      isNot: string;
      equals: string;
      greaterThan: string;
      lessThan: string;
      before: string;
      after: string;
    };
    yes: string;
    no: string;
    /** Text field placeholder, `{field}` in lower case. */
    typeField: string;
    /** Value picker placeholder, `{field}` in lower case. */
    selectField: string;
    selectValue: string;
    enterValue: string;
    apply: string;
    noOptions: string;
    search: string;
    noResults: string;
  };
}

export const DEFAULT_MEET_LABELS: MeetLabels = {
  common: {
    you: 'You',
    participant: 'Participant',
    guest: 'Guest',
    inCall: 'In call',
    viewPerson: 'View {name}',
    admit: 'Admit',
    deny: 'Deny',
    admitAll: 'Admit all',
    admitAllCount: 'Admit all ({count})',
    microphone: 'Microphone',
    camera: 'Camera',
    speaker: 'Speaker',
    copied: 'Copied',
    unnamedDevice: '{device} {id}',
  },
  leave: {
    leave: 'Leave call',
    leaveMeeting: 'Leave meeting',
    endForAll: 'End meeting for all',
  },
  recording: {
    starting: 'Starting…',
    startingHint: 'Recording is starting',
    startingTool: 'Starting recording…',
    pleaseWait: 'Please wait…',
    pleaseWaitElapsed: 'Please wait… {elapsed}',
    active: 'Recording',
    paused: 'Recording paused',
    stoppingTool: 'Stopping recording…',
    recordTool: 'Record',
    recordDescription: 'Capture the meeting',
    inProgress: 'Recording in progress',
    section: 'Recording',
    start: 'Start recording',
    stop: 'Stop recording',
    pause: 'Pause recording',
    resume: 'Resume recording',
    pausedToast: 'Recording paused',
    resumedToast: 'Recording resumed',
    stoppedToast: 'Recording stopped. It will be available shortly.',
  },
  header: {
    details: 'Details',
    people: 'People',
    chat: 'Chat',
    tools: 'Tools',
    minimize: 'Minimize',
    duration: 'Duration',
    detailsTitle: 'Meeting details',
    toolsTitle: 'Meeting tools',
    renameHint: 'Click to rename',
    titleInput: 'Meeting title',
  },
  controls: {
    turnOnMicrophone: 'Turn on microphone',
    turnOffMicrophone: 'Turn off microphone',
    turnOnCamera: 'Turn on camera',
    turnOffCamera: 'Turn off camera',
    microphoneOptions: 'Microphone options',
    cameraOptions: 'Camera options',
    shareScreen: 'Share screen',
    stopSharingScreen: 'Stop sharing screen',
    screenShareOptions: 'Screen share options',
    audio: 'Audio',
    shareSystemAudio: 'Share system audio',
    quality: 'Quality',
    resolutions: {
      fhd30: '1080p · 30 fps (recommended)',
      qhd30: '1440p · 30 fps (sharp)',
      uhd30: '4K · 30 fps (sharpest)',
      fhd60: '1080p · 60 fps (high motion)',
      hd30: '720p · 30 fps (low bandwidth)',
    },
    raiseHand: 'Raise hand',
    lowerHand: 'Lower hand',
    moreOptions: 'More options',
    backgroundEffects: 'Background effects',
    layout: 'Layout',
    layouts: { grid: 'Grid', spotlight: 'Spotlight', speaker: 'Speaker', sidebar: 'Sidebar' },
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit fullscreen',
    pictureInPicture: 'Picture in picture',
    hostControls: 'Host controls',
    meetingDetails: 'Meeting details',
    meetingTools: 'Meeting tools',
  },
  permissionHelp: DEFAULT_PERMISSION_HELP_LABELS,
  preview: DEFAULT_PREVIEW_VIEW_LABELS,
  connection: DEFAULT_CONNECTION_INDICATOR_LABELS,
  tools: DEFAULT_MEETING_TOOLS_LABELS,
  chat: {
    title: 'Chat',
    close: 'Close chat',
    unpin: 'Unpin',
    loading: 'Loading...',
    emptyTitle: 'No messages yet',
    emptyDescription: 'Send a message to start chatting',
    loadOlder: 'Load older messages',
    reply: 'Reply',
    addReaction: 'Add reaction',
    pinMessage: 'Pin message',
    unpinMessage: 'Unpin message',
    moreActions: 'More actions',
    copyText: 'Copy text',
    deleteMessage: 'Delete message',
    youSuffix: '(you)',
    messageCopied: 'Message copied',
    messagePinned: 'Message pinned',
    messageUnpinned: 'Message unpinned',
    bold: 'Bold',
    italic: 'Italic',
    underline: 'Underline',
    strikethrough: 'Strikethrough',
    bulletList: 'Bullet list',
    numberedList: 'Numbered list',
    placeholder: 'Type a message...',
    messageAs: 'Message as {name}',
    addAttachment: 'Add attachment',
    removeAttachment: 'Remove attachment',
    emoji: 'Emoji',
    mention: 'Mention someone',
    formatting: 'Formatting',
    send: 'Send message',
    mentionSearch: 'Mention someone...',
    noMentions: 'No one to mention',
  },
  chatNotification: {
    dismiss: 'Dismiss notification',
  },
  emojiPicker: {
    search: 'Search emoji...',
    empty: 'No emoji found',
    categories: {
      recent: 'Recently Used',
      smileys: 'Smileys',
      gestures: 'Gestures',
      hearts: 'Hearts',
      animals: 'Animals',
      food: 'Food',
      activities: 'Activities',
      travel: 'Travel',
      objects: 'Objects',
      flags: 'Flags',
    },
  },
  peopleList: {
    youHost: 'You (Host)',
    status: 'Status',
    inThisCall: 'In this call',
    waitingToJoin: 'Waiting to join',
    on: 'On',
    off: 'Off',
    microphoneOn: 'Microphone on',
    microphoneOff: 'Microphone off',
    cameraOn: 'Camera on',
    cameraOff: 'Camera off',
    none: 'None',
    groupBy: 'Group by',
    search: 'Search people...',
    addPeople: 'Add people',
    emptyTitle: 'No one here yet',
    emptyDescription: 'Participants will appear once they join the meeting.',
    noResultsTitle: 'No people found',
    noResultsDescription: "We couldn't find anyone matching your filter.",
  },
  peoplePanel: {
    copyLink: 'Copy meeting link',
    search: 'Search people...',
    waitingCount: 'Waiting to join ({count})',
    inCallCount: 'In this call ({count})',
    hostSuffix: '(Host)',
  },
  admitGuests: {
    title: 'Lobby notification',
    dismiss: 'Dismiss',
    isWaiting: 'is waiting in the lobby',
    denyEntry: 'Deny entry',
    othersWaiting: { one: '+{count} other person waiting', other: '+{count} others waiting' },
  },
  hostControls: {
    hostManagement: 'Host management',
    hostManagementDescription: 'Restrict what participants can enable in this meeting.',
    participantPermissions: 'Participant permissions',
    shareScreen: 'Share their screen',
    microphone: 'Turn on their microphone',
    microphoneDescription: 'Mutes all when turned off.',
    video: 'Turn on their video',
    videoDescription: 'Disables all cameras when turned off.',
    raiseHand: 'Raise hand',
    reactions: 'Send reactions',
    virtualBackgrounds: 'Use virtual backgrounds',
    recording: 'Recording',
    autoRecord: 'Auto-record meeting',
    autoRecordDescription:
      'Records on the server as soon as the first person joins. Transcript and summary are offered separately.',
    participantRecord: 'Allow participants to record',
    participantRecordDescription: 'Only the host can record when off.',
    liveCaptions: 'Live captions',
    liveCaptionsDescription:
      'Transcribes what people say for captions, translation and the live transcript. Someone already in the call may need to rejoin.',
    meetingAccess: 'Meeting access',
    waitingRoom: 'Waiting room',
    waitingRoomDescription: 'Participants must be admitted before joining.',
    hostMustJoinFirst: 'Host must join first',
  },
  effects: {
    title: 'Backgrounds and effects',
    close: 'Close',
    blurAndPersonal: 'Blur and personal',
    none: 'None',
    light: 'Light',
    strong: 'Strong',
    upload: 'Upload',
    galleries: {
      professional: 'Professional',
      nature: 'Nature',
      cozy: 'Cozy home',
      city: 'City',
      abstract: 'Abstract',
    },
    images: {
      modernOffice: 'Modern Office',
      bookshelf: 'Bookshelf',
      workspace: 'Workspace',
      minimalist: 'Minimalist',
      conference: 'Conference',
      library: 'Library',
      loft: 'Loft',
      meetingRoom: 'Meeting Room',
      coWorking: 'Co-working',
      glassOffice: 'Glass Office',
      startup: 'Startup',
      cornerOffice: 'Corner Office',
      whiteboard: 'Whiteboard',
      lounge: 'Lounge',
      brickWall: 'Brick Wall',
      penthouse: 'Penthouse',
      mountains: 'Mountains',
      beach: 'Beach',
      forest: 'Forest',
      lake: 'Lake',
      sunset: 'Sunset',
      aurora: 'Aurora',
      waterfall: 'Waterfall',
      desert: 'Desert',
      ocean: 'Ocean',
      cherryBlossom: 'Cherry Blossom',
      rainforest: 'Rainforest',
      lavender: 'Lavender',
      snowyPeaks: 'Snowy Peaks',
      autumn: 'Autumn',
      starrySky: 'Starry Sky',
      tropical: 'Tropical',
      livingRoom: 'Living Room',
      fireplace: 'Fireplace',
      coffeeShop: 'Coffee Shop',
      kitchen: 'Kitchen',
      readingNook: 'Reading Nook',
      cabin: 'Cabin',
      sunroom: 'Sunroom',
      balcony: 'Balcony',
      bedroom: 'Bedroom',
      bookshelfWall: 'Bookshelf Wall',
      gardenPatio: 'Garden Patio',
      candleRoom: 'Candle Room',
      diningRoom: 'Dining Room',
      plantCorner: 'Plant Corner',
      rustic: 'Rustic',
      windowSeat: 'Window Seat',
      newYork: 'New York',
      tokyo: 'Tokyo',
      london: 'London',
      paris: 'Paris',
      dubai: 'Dubai',
      sanFrancisco: 'San Francisco',
      singapore: 'Singapore',
      amsterdam: 'Amsterdam',
      hongKong: 'Hong Kong',
      sydney: 'Sydney',
      barcelona: 'Barcelona',
      chicago: 'Chicago',
      gradient: 'Gradient',
      neon: 'Neon',
      pastel: 'Pastel',
      geometric: 'Geometric',
      marble: 'Marble',
      waves: 'Waves',
      bokeh: 'Bokeh',
      smoke: 'Smoke',
      watercolor: 'Watercolor',
      darkTexture: 'Dark Texture',
      holographic: 'Holographic',
      minimalLines: 'Minimal Lines',
    },
  },
  participantMenu: {
    mute: 'Mute',
    unmute: 'Unmute',
    turnOnCamera: 'Turn on camera',
    turnOffCamera: 'Turn off camera',
    volume: 'Volume',
    muteForMe: 'Mute for me',
    unmuteForMe: 'Unmute for me',
    pin: 'Pin',
    unpin: 'Unpin',
    spotlight: 'Spotlight',
    sendMessage: 'Send message',
    viewProfile: 'View profile',
    leaveCall: 'Leave call',
    muteForEveryone: 'Mute for everyone',
    turnOffVideo: 'Turn off video',
    removeFromCall: 'Remove from call',
  },
  tile: {
    unpin: 'Unpin',
    moreOptions: 'More options',
    youArePresenting: 'You are presenting',
    screenOf: "{name}'s screen",
    resetZoom: 'Reset zoom',
    muteSharedAudio: 'Mute shared audio',
    unmuteSharedAudio: 'Unmute shared audio',
    audioMuted: 'Audio muted',
    audioOn: 'Audio on',
  },
  rightPanel: {
    titles: {
      info: 'Meeting details',
      people: 'People',
      settings: 'Host controls',
      tools: 'Meeting tools',
    },
    close: 'Close',
    hostControlsUnavailable: 'Host controls are not available in this view.',
    copyJoinInfo: 'Copy join info',
    joinInfoTitle: 'WeldMeet meeting',
    join: 'Join:',
    meetingId: 'Meeting ID:',
    description: 'Description',
    participants: 'Participants',
    inThisCall: { other: '{count} in this call' },
    scheduledAt: '{weekday}, {date} @ {time}',
  },
  shareLink: {
    title: "Your meeting's ready",
    description: 'Share this link to invite others.',
    dismiss: 'Dismiss',
    copyLink: 'Copy link',
    addPeople: 'Add people',
  },
  roomView: {
    others: { one: '{count} other', other: '{count} others' },
  },
  invite: {
    invitePeople: 'Invite people',
  },
  connecting: {
    connecting: 'Connecting...',
  },
  entityList: {
    search: 'Search...',
    rowActions: 'More actions',
    edit: 'Edit',
    duplicate: 'Duplicate',
    delete: 'Delete',
    loading: 'Loading...',
    loadError: 'Failed to load data',
    loadErrorHint: 'Please try again later',
    clearFilter: 'Clear filter',
  },
  filterPills: {
    filter: 'Filter',
    selectCondition: 'Select condition',
    operators: {
      contains: 'contains',
      notContains: 'not contains',
      is: 'is',
      isNot: 'is not',
      equals: 'equals',
      greaterThan: 'greater than',
      lessThan: 'less than',
      before: 'before',
      after: 'after',
    },
    yes: 'Yes',
    no: 'No',
    typeField: 'Type {field}',
    selectField: 'Select {field}',
    selectValue: 'Select value',
    enterValue: 'Enter value',
    apply: 'Apply',
    noOptions: 'No options available',
    search: 'Search...',
    noResults: 'No results',
  },
};
