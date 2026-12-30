/**
 * The browser's side of an outbound WeldCall call that runs on LiveKit: it
 * joins the call's room, publishes the microphone, plays the phone party's
 * audio and follows the SIP participant that the server dials into the room
 * (identity `sip-<callId>`, attribute `sip.callStatus`: dialing, ringing,
 * active, hangup). The server measures the call itself; this only drives the UI.
 *
 * `livekit-client` is loaded on first use, so it stays out of the initial bundle.
 */

import type { Room } from 'livekit-client';

/** What the create-call response says about a call that runs on LiveKit (`media`). */
export interface LiveKitCallMedia {
  engine: 'livekit';
  url: string;
  room: string;
  token: string;
}

/** The phone party's progress, as far as the browser can tell. */
export type LiveKitCallStatus = 'ringing' | 'connected';

export interface LiveKitCallHandlers {
  /** The phone party is being dialed (`ringing`) or has answered (`connected`). */
  onStatus: (status: LiveKitCallStatus) => void;
  /** The audio to draw level meters from; null until there is a track. */
  onStreams: (streams: { local: MediaStream | null; remote: MediaStream | null }) => void;
  /** The call is over: the phone party hung up, the room was deleted or the connection dropped. At most once. */
  onEnded: () => void;
}

export interface LiveKitCallSession {
  /** Turns the microphone on or off (muting keeps the track published). */
  setMicrophoneEnabled: (enabled: boolean) => Promise<void>;
  /** Silences the phone party's audio on this device only. */
  setSpeakerMuted: (muted: boolean) => void;
  /** Sends one keypad digit (RFC 4733 telephone-event). */
  sendDigit: (digit: string) => Promise<void>;
  /** Leaves the room; the session reports no further events. Safe to call twice. */
  disconnect: () => Promise<void>;
}

/** The SIP participant's attribute that carries the phone leg's state. */
const SIP_STATUS_ATTRIBUTE = 'sip.callStatus';

/** RFC 4733 event codes for the keypad. */
const DTMF_CODES: Readonly<Record<string, number>> = {
  '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '*': 10, '#': 11,
};

/** The RFC 4733 code of a keypad digit; undefined for anything a phone keypad lacks. */
export function dtmfCode(digit: string): number | undefined {
  return DTMF_CODES[digit];
}

/**
 * Joins the call's room with the microphone published. Rejects (after leaving
 * the room again) when the connection or the microphone fails; the caller
 * then ends the call.
 */
export async function joinLiveKitCall(
  media: LiveKitCallMedia,
  audio: HTMLAudioElement | null,
  handlers: LiveKitCallHandlers,
): Promise<LiveKitCallSession> {
  const { Room, RoomEvent, Track, ParticipantKind } = await import('livekit-client');

  const room: Room = new Room({
    // One audio track each way: nothing to adapt, and the phone leg has no video.
    adaptiveStream: false,
    dynacast: false,
    // LiveKit's own page-leave disconnect also fires on `beforeunload`, which
    // a `mailto:` or `tel:` link click raises while the page stays: it hung
    // up the call. `leaveOnUnload` below leaves on `pagehide`, when the page
    // really goes.
    disconnectOnPageLeave: false,
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });

  let finished = false;
  let remote: MediaStream | null = null;
  let local: MediaStream | null = null;
  let retryPlayback: (() => void) | null = null;

  // A call put on hold must not leave the shared audio element silenced for the next one.
  const releaseAudio = () => {
    if (audio) audio.muted = false;
  };

  const stopPlaybackRetry = () => {
    if (!retryPlayback) return;
    document.removeEventListener('pointerdown', retryPlayback);
    document.removeEventListener('keydown', retryPlayback);
    retryPlayback = null;
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    stopPlaybackRetry();
    releaseAudio();
    window.removeEventListener('pagehide', leaveOnUnload);
    handlers.onEnded();
  };

  const applySipStatus = (status: string | undefined) => {
    switch (status) {
      case 'active':
        handlers.onStatus('connected');
        break;
      case 'hangup':
        finish();
        void room.disconnect();
        break;
      default:
        // dialing, ringing, or not set yet: the carrier is placing the call.
        handlers.onStatus('ringing');
    }
  };

  // The browser may refuse to play until the person has interacted with the
  // page; a click or key press then starts the audio.
  const ensurePlayback = () => {
    if (finished || room.canPlaybackAudio) {
      stopPlaybackRetry();
      return;
    }
    room.startAudio().catch(() => {
      if (retryPlayback || finished) return;
      retryPlayback = () => {
        void room.startAudio().catch(() => undefined);
      };
      document.addEventListener('pointerdown', retryPlayback);
      document.addEventListener('keydown', retryPlayback);
    });
  };

  function leaveOnUnload() {
    void room.disconnect();
  }

  room
    // The phone party's audio only: the call worker, which greets the caller,
    // is in the room for a moment longer when a member picks up.
    .on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
      if (track.kind !== Track.Kind.Audio || participant.kind !== ParticipantKind.SIP) return;
      if (audio) track.attach(audio);
      remote = track.mediaStream ?? null;
      handlers.onStreams({ local, remote });
      ensurePlayback();
    })
    .on(RoomEvent.TrackUnsubscribed, (track, _publication, participant) => {
      if (track.kind !== Track.Kind.Audio || participant.kind !== ParticipantKind.SIP) return;
      if (audio) track.detach(audio);
      remote = null;
      handlers.onStreams({ local, remote });
    })
    .on(RoomEvent.AudioPlaybackStatusChanged, ensurePlayback)
    .on(RoomEvent.ParticipantConnected, (participant) => {
      if (participant.kind === ParticipantKind.SIP) applySipStatus(participant.attributes[SIP_STATUS_ATTRIBUTE]);
    })
    .on(RoomEvent.ParticipantAttributesChanged, (_changed, participant) => {
      if (participant.kind === ParticipantKind.SIP) applySipStatus(participant.attributes[SIP_STATUS_ATTRIBUTE]);
    })
    .on(RoomEvent.ParticipantDisconnected, (participant) => {
      // The phone party left; the server deletes the room next.
      if (participant.kind === ParticipantKind.SIP) {
        finish();
        void room.disconnect();
      }
    })
    .on(RoomEvent.Disconnected, finish);

  window.addEventListener('pagehide', leaveOnUnload);

  try {
    await room.connect(media.url, media.token);
    await room.localParticipant.setMicrophoneEnabled(true);
  } catch (error) {
    finished = true;
    stopPlaybackRetry();
    releaseAudio();
    window.removeEventListener('pagehide', leaveOnUnload);
    await room.disconnect().catch(() => undefined);
    throw error;
  }

  local = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStream ?? null;
  handlers.onStreams({ local, remote });

  return {
    setMicrophoneEnabled: async (enabled) => {
      await room.localParticipant.setMicrophoneEnabled(enabled);
    },
    setSpeakerMuted: (muted) => {
      if (audio) audio.muted = muted;
    },
    sendDigit: async (digit) => {
      const code = dtmfCode(digit);
      if (code === undefined) return;
      await room.localParticipant.publishDtmf(code, digit);
    },
    disconnect: async () => {
      finished = true;
      stopPlaybackRetry();
      releaseAudio();
      window.removeEventListener('pagehide', leaveOnUnload);
      await room.disconnect().catch(() => undefined);
    },
  };
}
