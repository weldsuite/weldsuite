import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { Board, emptySnapshot, makeSticky, type BoardPeer, type BoardPresence, type Op } from '@weldsuite/board-engine';
import { BoardController } from './board-controller';
import { History } from './history';

function board(): Board {
  const b = Board.fromSnapshot(emptySnapshot());
  for (const id of ['s1', 's2', 's3']) b.elements.set(id, makeSticky(0, 0, {}, { id, text: id }));
  return b;
}

const controller = () => new BoardController(board(), { userId: 'alice', userName: 'Alice', measurer: new MetricsMeasurer() });

const peer = (presence: BoardPresence, extra: Partial<BoardPeer> = {}): BoardPeer => ({
  clientId: 'c-bob',
  userId: 'bob',
  name: 'Bob',
  color: '#2563eb',
  canEdit: true,
  presence,
  ...extra,
});

/** Calls to React subscribers and to the canvas while `run` goes, the animation frame after it included. */
function notifications(c: BoardController, run: () => void): { react: number; render: number } {
  // Frames queued before this run are not counted.
  vi.advanceTimersByTime(50);
  const counts = { react: 0, render: 0 };
  const offReact = c.subscribe(() => counts.react++);
  const offRender = c.onRender(() => counts.render++);
  run();
  vi.advanceTimersByTime(50);
  offReact();
  offRender();
  return counts;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('others on the board', () => {
  it("redraw the canvas, not the editor, when only their cursor moves", () => {
    const c = controller();
    c.setPeers([peer({ cursor: [0, 0] })]);
    const counts = notifications(c, () => {
      for (let x = 1; x <= 30; x++) c.setPeers([peer({ cursor: [x, x], selection: ['s1'], viewport: [x, 0, 800, 600] })]);
    });
    expect(counts.render).toBe(30);
    expect(counts.react).toBe(0);
  });

  it('tell React when someone joins, leaves or starts presenting', () => {
    const c = controller();
    c.setPeers([peer({ cursor: [0, 0] })]);
    expect(notifications(c, () => c.setPeers([peer({ cursor: [0, 0] }), peer({}, { clientId: 'c-cara', userId: 'cara', name: 'Cara' })])).react).toBe(1);
    expect(notifications(c, () => c.setPeers([peer({ cursor: [5, 5], presenting: true })])).react).toBe(1);
    expect(notifications(c, () => c.setPeers([])).react).toBe(1);
  });

  it('move the camera of whoever follows them, telling React when the zoom changes', () => {
    const c = controller();
    c.setViewport(800, 600);
    c.setPeers([peer({ viewport: [0, 0, 800, 600] })]);
    c.follow('c-bob');
    const panned = notifications(c, () => c.setPeers([peer({ viewport: [400, 0, 800, 600] })]));
    expect(c.camera.x).toBe(400);
    expect(panned.react).toBe(0);
    const zoomed = notifications(c, () => c.setPeers([peer({ viewport: [0, 0, 1600, 1200] })]));
    expect(c.camera.zoom).toBe(0.5);
    expect(zoomed.react).toBe(1);
  });

  it('are gone to where they are now, not where React last saw them', () => {
    const c = controller();
    c.setViewport(800, 600);
    // The roster React holds: Bob as he joined, top left.
    c.setPeers([peer({ viewport: [0, 0, 800, 600] })]);
    // He works far to the right since; only his presence changed, so React was not told.
    expect(notifications(c, () => c.setPeers([peer({ viewport: [5000, 3000, 800, 600] })])).react).toBe(0);
    c.goToPeer('c-bob');
    expect(c.camera.x).toBe(5000);
    expect(c.camera.y).toBe(3000);
  });
});

describe('undo history while others edit', () => {
  it('moves only the steps a collaborator’s op touches', () => {
    const history = new History();
    const mine: Op = { type: 'set', id: 's1', patch: { x: 10 } };
    history.record(mine, { type: 'set', id: 's1', patch: { x: 0 } }, { before: [], after: [] });
    history.record({ type: 'set', id: 's2', patch: { fill: '#fff' } }, { type: 'set', id: 's2', patch: { fill: '#ffeb3b' } }, { before: [], after: [] });
    const [first, second] = history.undoStack.map((e) => e.inverse);

    // Someone else moves s3: neither step changes.
    history.remote({ type: 'batch', ops: [{ type: 'set', id: 's3', patch: { x: 5 } }, { type: 'set', id: 's3', patch: { y: 5 } }] });
    expect(history.undoStack[0]!.inverse).toBe(first);
    expect(history.undoStack[1]!.inverse).toBe(second);

    // Someone else deletes s1: undoing the move of s1 now does nothing.
    history.remote({ type: 'delete', ids: ['s1'] });
    expect(history.undoStack[0]!.inverse).toEqual({ type: 'batch', ops: [] });
    expect(history.undoStack[1]!.inverse).toBe(second);
  });
});
