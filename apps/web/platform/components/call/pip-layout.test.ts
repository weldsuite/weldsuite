import { describe, expect, it } from 'vitest';
import { selectPipLayout, type PipLayoutPeer } from './pip-layout';

const peer = (id: string, extra: Partial<PipLayoutPeer> = {}): PipLayoutPeer => ({ id, ...extra });
const screenTrack = {} as MediaStreamTrack;

describe('selectPipLayout', () => {
  const self = peer('me');

  it('shows the local participant alone while nobody else has joined', () => {
    expect(selectPipLayout(self, [], null)).toEqual({ kind: 'solo', self });
  });

  it('puts the one other person on the stage with a self-view', () => {
    const ann = peer('ann');
    expect(selectPipLayout(self, [ann], null)).toEqual({ kind: 'duo', main: ann, self });
  });

  it('shows a remote presenter’s screen before anyone’s camera', () => {
    const ann = peer('ann');
    const bob = peer('bob', { screenShareEnabled: true, screenShareTracks: { video: screenTrack } });
    expect(selectPipLayout(self, [ann, bob], 'ann')).toEqual({ kind: 'screen', presenter: bob });
  });

  it('ignores a share that has no video track yet', () => {
    const ann = peer('ann', { screenShareEnabled: true, screenShareTracks: { video: null } });
    expect(selectPipLayout(self, [ann], null).kind).toBe('duo');
  });

  it('lays out up to three others plus the local participant in join order', () => {
    const [ann, bob, cy] = [peer('ann'), peer('bob'), peer('cy')];
    const layout = selectPipLayout(self, [ann, bob, cy], 'bob');
    expect(layout).toEqual({
      kind: 'grid',
      tiles: [
        { peer: ann, isSelf: false },
        { peer: bob, isSelf: false },
        { peer: cy, isSelf: false },
        { peer: self, isSelf: true },
      ],
      hidden: 0,
    });
  });

  it('brings in the active speaker when they would not fit, and counts the rest', () => {
    const remotes = ['ann', 'bob', 'cy', 'dee', 'eve'].map((id) => peer(id));
    const layout = selectPipLayout(self, remotes, 'eve');
    expect(layout.kind).toBe('grid');
    if (layout.kind !== 'grid') return;
    expect(layout.tiles.map((t) => t.peer.id)).toEqual(['ann', 'bob', 'eve', 'me']);
    expect(layout.hidden).toBe(2);
  });
});
