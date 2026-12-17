/** Builders for the call widget tests: labels, people in a call and their media tracks. */

import type { MinimizedCallWidgetLabels } from './call-widget-labels';
import type { CallPeer } from './pip-call-window';

export const testLabels: MinimizedCallWidgetLabels = {
  turnOnMicrophone: 'Turn on microphone',
  turnOffMicrophone: 'Turn off microphone',
  turnOnCamera: 'Turn on camera',
  turnOffCamera: 'Turn off camera',
  stopSharing: 'Stop sharing',
  shareScreen: 'Share screen',
  lowerHand: 'Lower hand',
  raiseHand: 'Raise hand',
  moreOptions: 'More options',
  open: 'Open meeting',
  copyJoiningInfo: 'Copy joining info',
  popOut: 'Pop out',
  hide: 'Hide',
  leave: 'Leave meeting',
  you: 'You',
  participant: 'Participant',
  waitingForOthers: 'Waiting for others to join',
  connecting: 'Connecting…',
  youArePresenting: 'You are presenting',
  screenOf: "{name}'s screen",
  moreParticipants: '+{count}',
};

/** A stand-in for a camera, microphone or screen track (jsdom has no media devices). */
export function fakeTrack(id: string, kind: 'video' | 'audio' = 'video'): MediaStreamTrack {
  return { id, kind, enabled: true, readyState: 'live', stop: () => {} } as unknown as MediaStreamTrack;
}

export interface FakePeerFields {
  name: string;
  videoEnabled: boolean;
  videoTrack: MediaStreamTrack | null;
  audioEnabled: boolean;
  audioTrack: MediaStreamTrack | null;
  screenShareEnabled: boolean;
  screenShareTracks: { video: MediaStreamTrack | null; audio: MediaStreamTrack | null };
  picture: string | null;
}

/** A participant (or the local one) with the fields the widget reads: camera off and mic on unless overridden. */
export function fakePeer(id: string, fields: Partial<FakePeerFields> = {}): CallPeer {
  return {
    id,
    name: id,
    videoEnabled: false,
    videoTrack: null,
    audioEnabled: true,
    audioTrack: null,
    screenShareEnabled: false,
    screenShareTracks: { video: null, audio: null },
    picture: null,
    ...fields,
  } as unknown as CallPeer;
}

/** A participant whose camera is on. */
export function withCamera(id: string, fields: Partial<FakePeerFields> = {}): CallPeer {
  return fakePeer(id, { videoEnabled: true, videoTrack: fakeTrack(`${id}-cam`), ...fields });
}

/** A participant sharing their screen. */
export function presenting(id: string, fields: Partial<FakePeerFields> = {}): CallPeer {
  return fakePeer(id, {
    screenShareEnabled: true,
    screenShareTracks: { video: fakeTrack(`${id}-screen`), audio: fakeTrack(`${id}-screen-audio`, 'audio') },
    ...fields,
  });
}
