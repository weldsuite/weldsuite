/**
 * What the picture-in-picture window of a call shows, as a pure function of
 * who is in the call, so the Document PiP window and the canvas fallback of
 * the plain video PiP lay the call out the same way.
 */

/** The fields of a call participant the layout reads. */
export interface PipLayoutPeer {
  id: string;
  videoEnabled?: boolean;
  videoTrack?: MediaStreamTrack | null;
  screenShareEnabled?: boolean;
  screenShareTracks?: { video?: MediaStreamTrack | null } | null;
}

export interface PipLayoutTile<P> {
  peer: P;
  isSelf: boolean;
}

export type PipLayout<P> =
  /** A remote participant is presenting: their screen fills the window. */
  | { kind: 'screen'; presenter: P }
  /** Nobody else is here yet: the local participant fills the window. */
  | { kind: 'solo'; self: P | null }
  /** One other person: they fill the window, the local participant sits in a corner. */
  | { kind: 'duo'; main: P; self: P | null }
  /** Three or four tiles; `hidden` people did not fit (shown as "+N"). */
  | { kind: 'grid'; tiles: PipLayoutTile<P>[]; hidden: number };

/** Remote tiles in the grid next to the local participant's own tile. */
const GRID_REMOTE_SLOTS = 3;

/**
 * Pick what the PiP window shows:
 *   - a remote presenter's screen first;
 *   - else the local participant alone, one other person with a self-view in
 *     the corner, or a grid of up to three others plus the local participant.
 *
 * The grid keeps join order so tiles don't jump around every time someone
 * talks; only when the active speaker would be cut off do they take the last
 * remote slot.
 */
export function selectPipLayout<P extends PipLayoutPeer>(
  self: P | null,
  remotes: readonly P[],
  activeSpeakerId: string | null | undefined,
): PipLayout<P> {
  const presenter = remotes.find((p) => p.screenShareEnabled && p.screenShareTracks?.video);
  if (presenter) return { kind: 'screen', presenter };

  if (remotes.length === 0) return { kind: 'solo', self };
  if (remotes.length === 1) return { kind: 'duo', main: remotes[0], self };

  const visible = remotes.slice(0, GRID_REMOTE_SLOTS);
  const speaker = activeSpeakerId ? remotes.find((p) => p.id === activeSpeakerId) : undefined;
  if (speaker && !visible.includes(speaker)) visible[visible.length - 1] = speaker;

  const tiles: PipLayoutTile<P>[] = visible.map((peer) => ({ peer, isSelf: false }));
  if (self) tiles.push({ peer: self, isSelf: true });
  return { kind: 'grid', tiles, hidden: remotes.length - visible.length };
}

/** A participant's camera track while it is on. */
function cameraTrack(peer: PipLayoutPeer | null | undefined): MediaStreamTrack | null {
  return peer?.videoEnabled ? peer.videoTrack ?? null : null;
}

/**
 * The one video a plain (video-element) picture-in-picture window can show
 * for a layout: the presenter's screen, else the camera of the person on the
 * stage (the active speaker in a grid, else the first remote with a camera).
 * Null when nobody on the stage has a camera on: the PiP then shows a drawn
 * card of the call instead.
 */
export function pickPipVideoTrack<P extends PipLayoutPeer>(
  layout: PipLayout<P>,
  activeSpeakerId: string | null | undefined,
): MediaStreamTrack | null {
  switch (layout.kind) {
    case 'screen':
      return layout.presenter.screenShareTracks?.video ?? null;
    case 'solo':
      return cameraTrack(layout.self);
    case 'duo':
      return cameraTrack(layout.main);
    case 'grid': {
      const remotes = layout.tiles.filter((tile) => !tile.isSelf).map((tile) => tile.peer);
      const speaker = activeSpeakerId ? remotes.find((p) => p.id === activeSpeakerId) : undefined;
      return cameraTrack(speaker) ?? remotes.map(cameraTrack).find((track) => track !== null) ?? null;
    }
  }
}
