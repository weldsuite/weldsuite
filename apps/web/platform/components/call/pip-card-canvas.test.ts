import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PIP_CARD_HEIGHT, PIP_CARD_WIDTH, drawPipCard, pipCardCells, type PipCardState } from './pip-card-canvas';
import type { CallPeer } from './pip-call-window';
import { selectPipLayout } from './pip-layout';
import { fakePeer, presenting, testLabels } from './test-fixtures';

const me = fakePeer('me', { name: 'Gert van den Berg' });

describe('pipCardCells', () => {
  it('shows the local participant alone, muted from the call state', () => {
    const cells = pipCardCells(selectPipLayout<CallPeer>(me, [], null), true, testLabels);
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({ name: 'You', initials: 'GB', muted: true });
    expect(cells[0]?.tile).toMatch(/\S/);
    expect(cells[0]?.avatar).toMatch(/\S/);
    expect(cells[0]?.initialsColor).toMatch(/\S/);
  });

  it('puts the other person first in a one-to-one call', () => {
    const ann = fakePeer('ann', { name: 'Ann Peeters', audioEnabled: false });
    const cells = pipCardCells(selectPipLayout<CallPeer>(me, [ann], null), false, testLabels);
    expect(cells.map((c) => [c.name, c.muted])).toEqual([
      ['Ann Peeters', true],
      ['You', false],
    ]);
  });

  it('draws the grid\'s people in its order', () => {
    const remotes = ['a', 'b', 'c', 'd'].map((id) => fakePeer(id, { name: `Person ${id}` }));
    const cells = pipCardCells(selectPipLayout<CallPeer>(me, remotes, null), false, testLabels);
    expect(cells.map((c) => c.name)).toEqual(['Person a', 'Person b', 'Person c', 'You']);
  });

  it('draws a presenter as a person', () => {
    const cells = pipCardCells(selectPipLayout<CallPeer>(me, [presenting('ann', { name: 'Ann' })], null), false, testLabels);
    expect(cells.map((c) => c.name)).toEqual(['Ann']);
  });

  it('names people without a name, and keeps a local tile without a participant yet', () => {
    expect(pipCardCells(selectPipLayout<CallPeer>(null, [], null), false, testLabels).map((c) => c.name)).toEqual(['You']);
    const unnamed = fakePeer('x', { name: '' });
    expect(pipCardCells(selectPipLayout<CallPeer>(me, [unnamed], null), false, testLabels)[0]).toMatchObject({
      name: 'Participant',
      initials: 'P',
    });
  });
});

type Call = [method: string, ...args: unknown[]];

/** A 2D context that records what is drawn; text measures 10px per character. */
function recordingContext() {
  const calls: Call[] = [];
  const props: Record<string, unknown> = {};
  const ctx = new Proxy(props, {
    get(target, key: string) {
      if (key === 'measureText') return (text: string) => ({ width: text.length * 10 });
      if (key in target) return target[key];
      return (...args: unknown[]) => { calls.push([key, ...args]); };
    },
    set(target, key: string, value) {
      target[key] = value;
      calls.push([`set ${key}`, value]);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  const texts = () => calls.filter(([m]) => m === 'fillText').map(([, text]) => text as string);
  return { ctx, calls, texts };
}

class FakePath2D {
  constructor(readonly d: string) {}
}

beforeEach(() => {
  vi.stubGlobal('Path2D', FakePath2D);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function card(state: Partial<PipCardState>): PipCardState {
  return { title: 'Instant Meeting', duration: 754, note: null, cells: [], moreLabel: null, ...state };
}

describe('drawPipCard', () => {
  const cells = pipCardCells(
    selectPipLayout<CallPeer>(me, ['a', 'b', 'c', 'd'].map((id) => fakePeer(id, { name: `Person ${id}`, audioEnabled: id !== 'b' })), null),
    true,
    testLabels,
  );

  it('fills the whole card and writes the title and running time', () => {
    const { ctx, calls, texts } = recordingContext();
    drawPipCard(ctx, card({ cells: cells.slice(0, 1) }));
    expect(calls[0]).toEqual(['set fillStyle', '#202124']);
    expect(calls[1]).toEqual(['fillRect', 0, 0, PIP_CARD_WIDTH, PIP_CARD_HEIGHT]);
    expect(texts()).toEqual(expect.arrayContaining(['12:34', 'Instant Meeting', 'Person a']));
  });

  it('writes hours once the call passes an hour', () => {
    const { ctx, texts } = recordingContext();
    drawPipCard(ctx, card({ duration: 3723 }));
    expect(texts()).toContain('1:02:03');
  });

  it('draws each person with initials and a name, and a mic-off icon for the muted ones', () => {
    const { ctx, calls, texts } = recordingContext();
    drawPipCard(ctx, card({ cells }));
    expect(texts()).toEqual(expect.arrayContaining(['PA', 'PB', 'PC', 'GB', 'Person a', 'Person b', 'Person c', 'You']));
    // Person b and the local participant are muted: six strokes each.
    expect(calls.filter(([m]) => m === 'stroke')).toHaveLength(12);
  });

  it('cuts a title that does not fit with an ellipsis', () => {
    const { ctx, texts } = recordingContext();
    drawPipCard(ctx, card({ title: 'A'.repeat(200) }));
    const title = texts().find((text) => text.startsWith('A'));
    expect(title?.endsWith('…')).toBe(true);
    expect((title?.length ?? 0) * 10).toBeLessThanOrEqual(PIP_CARD_WIDTH);
  });

  it('adds the note under the people and the "+N" chip', () => {
    const { ctx, texts } = recordingContext();
    drawPipCard(ctx, card({ cells, note: 'Waiting for others to join', moreLabel: '+2' }));
    expect(texts()).toEqual(expect.arrayContaining(['Waiting for others to join', '+2']));
  });

  it('draws at most four people', () => {
    const { ctx, texts } = recordingContext();
    const five = [...cells, { ...cells[0]!, name: 'Fifth', initials: 'FI' }];
    drawPipCard(ctx, card({ cells: five }));
    expect(texts()).not.toContain('Fifth');
  });
});
