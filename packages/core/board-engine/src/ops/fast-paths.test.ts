import { describe, expect, it } from 'vitest';
import { Board } from '../model/board';
import { makeShape, makeSticky } from '../model/defaults';
import type { BoardElement } from '../model/types';
import { rng } from '../test-support';
import { applyOp } from './apply';
import { composeSets } from './compose';
import { footprint } from './footprint';
import { transform } from './transform';
import { batch, normalize, type Op } from './types';

/** `transform` as it was before the footprint fast path: every pair of ops, one by one. */
function everyPair(a: Op, b: Op, aWins: boolean): Op {
  if (b.type === 'batch') {
    let out = a;
    for (const bi of b.ops) out = everyPair(out, bi, aWins);
    return out;
  }
  if (a.type === 'batch') {
    let against: Op = b;
    const ops = a.ops.map((ai) => {
      const t = everyPair(ai, against, aWins);
      against = everyPair(against, ai, !aWins);
      return t;
    });
    return normalize({ type: 'batch', ops });
  }
  // Two simple ops never take the fast path.
  return transform(a, b, aWins);
}

const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

/** Any op on a few ids (transform does not need them to be valid on a board), batches of up to six included. */
function randomOp(random: () => number, depth = 0): Op {
  const id = () => IDS[Math.floor(random() * IDS.length)]!;
  const r = random();
  if (r < 0.3 && depth < 2) return { type: 'batch', ops: Array.from({ length: 1 + Math.floor(random() * 6) }, () => randomOp(random, depth + 1)) };
  if (r < 0.45) {
    const parent = random() < 0.2 ? null : random() < 0.4 ? id() : undefined;
    const el: BoardElement = { ...makeShape('rectangle', 0, 0, 10, 10, { order: 'a0' }, { id: id() }), ...(parent !== undefined ? { parent } : {}) };
    return { type: 'create', elements: [el] };
  }
  if (r < 0.55) return { type: 'delete', ids: [id(), ...(random() < 0.5 ? [id()] : [])] };
  if (r < 0.75) {
    const patch: Record<string, unknown> = random() < 0.5 ? { x: Math.floor(random() * 9) } : { y: 1 };
    if (random() < 0.25) patch.parent = random() < 0.3 ? null : id();
    if (random() < 0.1) patch.text = { text: 'swap', marks: [] };
    return { type: 'set', id: id(), patch };
  }
  if (r < 0.82) return { type: 'insertText', id: id(), at: Math.floor(random() * 4), text: { text: 'xy', marks: [] } };
  if (r < 0.88) return { type: 'deleteText', id: id(), from: 1, to: 3 };
  if (r < 0.92) return { type: 'formatText', id: id(), at: 0, runs: [[3, { b: true }]] };
  if (r < 0.96) return { type: 'setBoard', patch: { grid: random() < 0.5 ? 'dots' : 'none' } };
  return { type: 'vote', user: random() < 0.5 ? 'u1' : 'u2', elements: [id()] };
}

describe('transform fast path', () => {
  it('gives exactly what transforming every pair gives', () => {
    const random = rng(7);
    for (let i = 0; i < 20_000; i++) {
      const a = normalize(randomOp(random));
      const b = normalize(randomOp(random));
      const aWins = random() < 0.5;
      expect(JSON.stringify(transform(a, b, aWins))).toBe(JSON.stringify(everyPair(a, b, aWins)));
    }
  });

  it('treats a create with an explicitly top-level element as touching everything', () => {
    const create: Op = { type: 'create', elements: [{ ...makeShape('rectangle', 0, 0, 10, 10, { order: 'a0' }, { id: 'x' }), parent: null }] };
    expect(footprint(create)).toBeNull();
    // A delete of anything drops the null: the fast path must not skip it.
    const deletes: Op = batch([{ type: 'delete', ids: ['p'] }, { type: 'delete', ids: ['q'] }]);
    expect(transform(create, deletes, true)).toEqual(everyPair(create, deletes, true));
  });

  it('transforms two drags of different elements in linear time', () => {
    const drag = (prefix: string): Op => batch(Array.from({ length: 2000 }, (_, i) => ({ type: 'set' as const, id: `${prefix}${i}`, patch: { x: i, y: i } })));
    const a = drag('a');
    const b = drag('b');
    const start = performance.now();
    expect(transform(a, b, true)).toEqual(a);
    // Every pair would be 4,000,000 transforms; the fast path is a few thousand set lookups.
    expect(performance.now() - start).toBeLessThan(250);
  });
});

describe('composeSets', () => {
  function board(): Board {
    const b = Board.create();
    applyOp(b, { type: 'create', elements: [makeSticky(0, 0, {}, { id: 's1', text: 'one' }), makeShape('rectangle', 10, 10, 50, 50, {}, { id: 's2' })] });
    return b;
  }

  it('folds moves into one set per element, with the same effect and an exact inverse', () => {
    const random = rng(3);
    for (let run = 0; run < 200; run++) {
      const sequential = board();
      const folded = board();
      const original = JSON.stringify(folded.toSnapshot());
      let op: Op = { type: 'batch', ops: [] };
      let inverse: Op = { type: 'batch', ops: [] };
      for (let step = 0; step < 6; step++) {
        const next: Op = batch(
          ['s1', 's2']
            .filter(() => random() < 0.7)
            .map((id) => ({ type: 'set' as const, id, patch: random() < 0.5 ? { x: Math.floor(random() * 100), y: step } : { w: 60 + step, fill: random() < 0.2 ? null : '#ffeb3b' } })),
        );
        const nextInverse = applyOp(sequential, next);
        op = composeSets(op, next)!;
        inverse = composeSets(nextInverse, inverse)!;
      }
      applyOp(folded, op);
      expect(JSON.stringify(folded.toSnapshot())).toBe(JSON.stringify(sequential.toSnapshot()));
      expect(op.type === 'batch' ? op.ops.length : 1).toBeLessThanOrEqual(2);
      applyOp(folded, inverse);
      expect(JSON.stringify(folded.toSnapshot())).toBe(original);
    }
  });

  it('leaves anything but property sets, and moves between frames, unfolded', () => {
    const move: Op = { type: 'set', id: 's1', patch: { x: 1 } };
    expect(composeSets(move, { type: 'insertText', id: 's1', at: 0, text: { text: 'a', marks: [] } })).toBeNull();
    expect(composeSets(move, { type: 'delete', ids: ['s1'] })).toBeNull();
    expect(composeSets(move, { type: 'set', id: 's2', patch: { parent: 'f1' } })).toBeNull();
    expect(composeSets(move, { type: 'set', id: 's1', patch: { x: 2 } })).toEqual({ type: 'set', id: 's1', patch: { x: 2 } });
  });
});
