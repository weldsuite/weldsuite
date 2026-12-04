import type { ClientMessage, Outgoing, ServerMessage } from '@weldsuite/collab';
import { describe, expect, it } from 'vitest';
import { createSlidesClient, createSlidesRoom, type SlidesPresence } from './collab/adapter';
import {
  addSlide,
  deleteElements,
  deleteSlides,
  duplicateSlides,
  groupElements,
  insertElements,
  moveSlides,
  reorderElements,
  setStoryText,
  ungroup,
} from './editing/commands';
import { newPresentation } from './model/defaults';
import { Presentation, notesStoryId, textStoryId } from './model/presentation';
import type { SlidesNode } from './model/types';
import { applyOp } from './ops/apply';
import { isWellFormedOp } from './ops/shape';
import { transform } from './ops/transform';
import type { Op } from './ops/types';
import { validateOp } from './ops/validate';
import { isWellFormedSnapshot } from './serialize/snapshot-shape';
import { counterIds, randomOp, rng, tableContent } from './test-support';

function snap(p: Presentation): string {
  return JSON.stringify(p.toSnapshot());
}

function clone(p: Presentation): Presentation {
  return Presentation.fromSnapshot(p.toSnapshot());
}

/** A presentation with the default design and `slides` slides, ids from `makeId`. */
function deck(makeId: () => string, slides = 2): Presentation {
  const p = newPresentation({}, makeId);
  for (let i = 1; i < slides; i++) applyOp(p, addSlide(p, {}, makeId).op);
  return p;
}

function apply(p: Presentation, op: Op): Op {
  if (!isWellFormedOp(JSON.parse(JSON.stringify(op)))) throw new Error(`malformed: ${JSON.stringify(op)}`);
  const error = validateOp(p, op);
  if (error) throw new Error(error);
  return applyOp(p, op);
}

describe('new presentation', () => {
  it('has a theme, a master, the standard layouts and a title slide', () => {
    const p = newPresentation({}, counterIds('n'));
    expect(p.themes()).toHaveLength(1);
    expect(p.masters()).toHaveLength(1);
    expect(p.allLayouts().map((l) => l.type)).toEqual(['title', 'obj', 'secHead', 'twoObj', 'twoTxTwoObj', 'titleOnly', 'blank', 'objTx', 'picTx']);
    const [slide] = p.slides();
    expect(p.effectiveLayout(slide!)?.type).toBe('title');
    expect(p.elements(slide!.id).map((e) => e.placeholder?.type)).toEqual(['ctrTitle', 'subTitle']);
    expect(isWellFormedSnapshot(p.toSnapshot())).toBe(true);
  });

  it('scales the layouts to the slide size', () => {
    const p = newPresentation({ width: 720, height: 540 }, counterIds('n'));
    const title = p.elements(p.masters()[0]!.id).find((e) => e.placeholder?.type === 'title')!;
    expect(title.x).toBeCloseTo(66 * 0.75);
    expect(title.w).toBeCloseTo(828 * 0.75);
  });
});

describe('apply', () => {
  it('returns exact inverses', { timeout: 120_000 }, () => {
    for (let seed = 1; seed <= 15; seed++) {
      const random = rng(seed);
      const makeId = counterIds(`i${seed}_`);
      const p = deck(makeId, 3);
      for (let step = 0; step < 300; step++) {
        const op = randomOp(p, random, makeId);
        if (!op) continue;
        expect(isWellFormedOp(JSON.parse(JSON.stringify(op)))).toBe(true);
        expect(validateOp(p, op)).toBeNull();
        const before = snap(p);
        const inverse = applyOp(p, op);
        const after = snap(p);
        expect(validateOp(p, inverse)).toBeNull();
        applyOp(p, inverse);
        expect(snap(p)).toBe(before);
        applyOp(p, op);
        expect(snap(p)).toBe(after);
      }
      expect(isWellFormedSnapshot(p.toSnapshot())).toBe(true);
    }
  });

  it('deletes and restores what a node owns', () => {
    const makeId = counterIds('d');
    const p = deck(makeId);
    const slide = p.slides()[0]!;
    const title = p.elements(slide.id)[0]!;
    apply(p, setStoryText(p, textStoryId(title.id), 'Quarterly review'));
    apply(p, setStoryText(p, notesStoryId(slide.id), 'Say hello'));
    const before = snap(p);
    const inverse = apply(p, deleteSlides(p, [slide.id]));
    expect(p.text.stories.has(textStoryId(title.id))).toBe(false);
    expect(p.text.stories.has(notesStoryId(slide.id))).toBe(false);
    applyOp(p, inverse);
    expect(snap(p)).toBe(before);
    expect(p.text.stories.get(textStoryId(title.id))!.text()).toBe('Quarterly review\n');
  });
});

describe('shape checks', () => {
  const el = { id: 'e1', kind: 'element', type: 'shape', owner: 's1', order: 'a0', x: 0, y: 0, w: 10, h: 10 };

  it('accepts well-formed ops', () => {
    expect(isWellFormedOp({ type: 'create', nodes: [el], text: { 't:e1': { text: 'hi\n' } } })).toBe(true);
    expect(isWellFormedOp({ type: 'set', id: 'e1', patch: { x: 5, fill: { type: 'solid', color: { scheme: 'accent1', lumMod: 0.75 } } } })).toBe(true);
    expect(isWellFormedOp({ type: 'text', op: { type: 'insert', story: 't:e1', at: 0, content: { text: 'x' } } })).toBe(true);
    expect(isWellFormedOp({ type: 'setProps', patch: { loop: true } })).toBe(true);
  });

  it('refuses malformed ones', () => {
    expect(isWellFormedOp({ type: 'create', nodes: [{ ...el, src: 'drive:x' }] })).toBe(false);
    expect(isWellFormedOp({ type: 'create', nodes: [{ ...el, id: 'a:b' }] })).toBe(false);
    expect(isWellFormedOp({ type: 'create', nodes: [{ ...el, fill: { type: 'solid', color: { rgb: 'red' } } }] })).toBe(false);
    expect(isWellFormedOp({ type: 'create', nodes: [{ ...el, link: 'javascript:alert(1)' }] })).toBe(false);
    expect(isWellFormedOp({ type: 'set', id: 'e1', patch: { bogus: 1 } })).toBe(false);
    expect(isWellFormedOp({ type: 'set', id: 'e1', patch: { x: Number.NaN } })).toBe(false);
    expect(isWellFormedOp({ type: 'text', op: { type: 'createStory', story: 'hdr:x' } })).toBe(false);
    expect(isWellFormedOp({ type: 'text', op: { type: 'patchStyles', set: {} } })).toBe(false);
    expect(isWellFormedOp({ type: 'setProps', patch: { width: null } })).toBe(false);
    expect(isWellFormedOp({ type: 'nope' })).toBe(false);
  });
});

describe('validation', () => {
  const makeId = counterIds('v');
  const p = deck(makeId);
  const slide = p.slides()[0]!;
  const shape = p.elements(slide.id)[0]!;
  const base = { kind: 'element' as const, owner: slide.id, order: 'a5', x: 0, y: 0, w: 10, h: 10 };

  it('needs what a node lives on', () => {
    expect(validateOp(p, { type: 'create', nodes: [{ ...base, id: 'x1', type: 'shape', owner: 'missing' }] })).not.toBeNull();
    expect(validateOp(p, { type: 'create', nodes: [{ id: 'x2', kind: 'effect', slide: slide.id, order: 'a0', target: 'missing', class: 'entrance', preset: 'fade', trigger: 'click' }] })).not.toBeNull();
  });

  it('refuses ids in use and references to the wrong kind of node', () => {
    expect(validateOp(p, { type: 'create', nodes: [{ ...base, id: shape.id, type: 'shape' }] })).not.toBeNull();
    expect(validateOp(p, { type: 'set', id: shape.id, patch: { parent: slide.id } })).not.toBeNull();
    expect(validateOp(p, { type: 'set', id: slide.id, patch: { layout: shape.id } })).not.toBeNull();
    expect(validateOp(p, { type: 'set', id: shape.id, patch: { src: 'drive:x' } })).not.toBeNull();
    // A reference to something someone deleted meanwhile is harmless.
    expect(validateOp(p, { type: 'set', id: shape.id, patch: { parent: 'gone' } })).toBeNull();
  });

  it('keeps tables in table elements and text in owned stories', () => {
    const id = makeId();
    const table = tableContent(id, 2, 2, makeId);
    expect(validateOp(p, { type: 'create', nodes: [{ ...base, id, type: 'table' }] })).not.toBeNull();
    expect(validateOp(p, { type: 'create', nodes: [{ ...base, id, type: 'table' }], text: { [textStoryId(id)]: table } })).toBeNull();
    expect(validateOp(p, { type: 'create', nodes: [{ ...base, id, type: 'shape' }], text: { [textStoryId(id)]: table } })).not.toBeNull();
    expect(validateOp(p, { type: 'create', nodes: [{ ...base, id, type: 'shape' }], text: { 't:other': { text: 'x\n' } } })).not.toBeNull();
    expect(validateOp(p, { type: 'text', op: { type: 'insert', story: 'body', at: 0, content: { text: 'x' } } })).not.toBeNull();
    apply(p, { type: 'create', nodes: [{ ...base, id, type: 'table' }], text: { [textStoryId(id)]: table } });
    expect(validateOp(p, { type: 'text', op: { type: 'insert', story: textStoryId(id), at: 0, content: { text: 'x' } } })).not.toBeNull();
    const cell = [...p.text.stories.keys()].find((sid) => sid.startsWith(`cell:${id}:`))!;
    expect(validateOp(p, { type: 'text', op: { type: 'insert', story: cell, at: 0, content: { text: 'x' } } })).toBeNull();
  });
});

describe('transform', () => {
  /** Both orders of two concurrent ops end in the same presentation, and each transformed op is valid. */
  function converge(p: Presentation, a: Op, b: Op): Presentation {
    const left = clone(p);
    apply(left, b);
    apply(left, transform(a, b, true));
    const right = clone(p);
    apply(right, a);
    apply(right, transform(b, a, false));
    expect(snap(left)).toBe(snap(right));
    return left;
  }

  it('merges concurrent typing in one text box', () => {
    const makeId = counterIds('t');
    const p = deck(makeId);
    const title = p.elements(p.slides()[0]!.id)[0]!;
    const sid = textStoryId(title.id);
    apply(p, setStoryText(p, sid, 'ac'));
    const out = converge(p, { type: 'text', op: { type: 'insert', story: sid, at: 1, content: { text: 'b' } } }, { type: 'text', op: { type: 'insert', story: sid, at: 2, content: { text: 'd' } } });
    expect(out.text.stories.get(sid)!.text()).toBe('abcd\n');
  });

  it('removes what one person adds to a slide another deletes', () => {
    const makeId = counterIds('c');
    const p = deck(makeId);
    const slide = p.slides()[1]!;
    const add = insertElements(p, slide.id, [{ type: 'shape', x: 0, y: 0, w: 10, h: 10, text: { text: 'hi' } }], {}, makeId);
    const out = converge(p, add.op, deleteSlides(p, [slide.id]));
    expect(out.nodes.has(add.ids[0]!)).toBe(false);
    expect(out.text.stories.has(textStoryId(add.ids[0]!))).toBe(false);
    converge(p, deleteSlides(p, [slide.id]), add.op);
  });

  it('keeps the later value of a property both changed', () => {
    const makeId = counterIds('s');
    const p = deck(makeId);
    const el = p.elements(p.slides()[0]!.id)[0]!;
    const out = converge(p, { type: 'set', id: el.id, patch: { x: 1, y: 2 } }, { type: 'set', id: el.id, patch: { x: 3, w: 4 } });
    expect(out.get(el.id, 'element')).toMatchObject({ x: 1, y: 2, w: 4 });
  });

  it('converges for random concurrent pairs', { timeout: 120_000 }, () => {
    for (let seed = 1; seed <= 30; seed++) {
      const random = rng(seed * 7);
      const makeId = counterIds(`p${seed}_`);
      const p = deck(makeId, 3);
      for (let step = 0; step < 150; step++) {
        const a = randomOp(p, random, makeId);
        const b = randomOp(p, random, makeId);
        if (a && b) converge(p, a, b);
        const next = randomOp(p, random, makeId);
        if (next) apply(p, next);
      }
    }
  });
});

describe('commands', () => {
  it('adds a slide on the layout of the slide before it, with its placeholders', () => {
    const makeId = counterIds('a');
    const p = deck(makeId);
    const before = p.slides()[1]!;
    const { op, slide } = addSlide(p, { after: before.id }, makeId);
    apply(p, op);
    expect(p.slides().at(-1)!.id).toBe(slide);
    expect(p.elements(slide).map((e) => e.placeholder?.type)).toEqual(['title', 'obj']);
  });

  it('duplicates a slide with its text, table and effects under new ids', () => {
    const makeId = counterIds('u');
    const p = deck(makeId);
    const slide = p.slides()[0]!;
    const title = p.elements(slide.id)[0]!;
    apply(p, setStoryText(p, textStoryId(title.id), 'Hello'));
    const tableId = makeId();
    apply(p, { type: 'create', nodes: [{ id: tableId, kind: 'element', type: 'table', owner: slide.id, order: 'a5', x: 0, y: 0, w: 100, h: 50 }], text: { [textStoryId(tableId)]: tableContent(tableId, 1, 2, makeId) } });
    apply(p, { type: 'create', nodes: [{ id: makeId(), kind: 'effect', slide: slide.id, order: 'a0', target: title.id, class: 'entrance', preset: 'fade', trigger: 'click' }] });
    const { op, slides } = duplicateSlides(p, [slide.id], makeId);
    apply(p, op);
    const copy = slides[0]!;
    expect(p.slides()[1]!.id).toBe(copy);
    const [copyTitle, , copyTable] = p.elements(copy);
    expect(copyTitle!.id).not.toBe(title.id);
    expect(p.text.stories.get(textStoryId(copyTitle!.id))!.text()).toBe('Hello\n');
    expect(p.text.tables.has(copyTable!.id)).toBe(true);
    expect([...p.text.stories.keys()].filter((sid) => sid.startsWith(`cell:${copyTable!.id}:`))).toHaveLength(2);
    expect(p.effects(copy)[0]!.target).toBe(copyTitle!.id);
    expect(isWellFormedSnapshot(p.toSnapshot())).toBe(true);
  });

  it('moves, groups, ungroups and restacks', () => {
    const makeId = counterIds('g');
    const p = deck(makeId, 3);
    const [s1, s2, s3] = p.slides();
    apply(p, moveSlides(p, [s3!.id], s1!.id));
    expect(p.slides().map((s) => s.id)).toEqual([s3!.id, s1!.id, s2!.id]);

    const { ids } = (() => {
      const r = insertElements(p, s1!.id, [1, 2, 3].map((i) => ({ type: 'shape' as const, x: i * 10, y: 0, w: 10, h: 10 })), {}, makeId);
      apply(p, r.op);
      return r;
    })();
    const { op, group } = groupElements(p, [ids[0]!, ids[2]!], makeId);
    apply(p, op);
    expect(p.children(group!).map((e) => e.id)).toEqual([ids[0], ids[2]]);
    expect(p.get(group!, 'element')).toMatchObject({ x: 10, w: 30 });
    apply(p, ungroup(p, group!));
    expect(p.nodes.has(group!)).toBe(false);
    // Grouping moved the first one up to the group's place, the topmost member's.
    const top = p.elements(s1!.id).map((e) => e.id);
    expect(top.slice(-3)).toEqual([ids[1], ids[0], ids[2]]);

    apply(p, reorderElements(p, [ids[0]!], 'front'));
    expect(p.elements(s1!.id).at(-1)!.id).toBe(ids[0]);
    apply(p, reorderElements(p, [ids[0]!], 'backward'));
    expect(p.elements(s1!.id).at(-2)!.id).toBe(ids[0]);
    apply(p, deleteElements(p, [ids[1]!]));
    expect(p.nodes.has(ids[1]!)).toBe(false);
  });
});

describe('snapshot check', () => {
  it('refuses dangling lifelines and stray stories', () => {
    const p = deck(counterIds('k'));
    const s = p.toSnapshot();
    expect(isWellFormedSnapshot(s)).toBe(true);
    const orphan: SlidesNode = { id: 'orphan', kind: 'element', type: 'shape', owner: 'missing', order: 'a0', x: 0, y: 0, w: 1, h: 1 };
    expect(isWellFormedSnapshot({ ...s, nodes: [...s.nodes, orphan] })).toBe(false);
    expect(isWellFormedSnapshot({ ...s, text: { ...s.text, stories: { ...s.text.stories, 't:nobody': { text: '\n' } } } })).toBe(false);
    expect(isWellFormedSnapshot({ ...s, version: 99 })).toBe(false);
  });
});

type Room = ReturnType<typeof createSlidesRoom>;
type Client = ReturnType<typeof createSlidesClient>;

function simulate(seed: number, clients: number, steps: number): { room: Room; clients: Client[]; rejects: number } {
  const random = rng(seed);
  const makeId = counterIds(`x${seed}_`);
  const room = createSlidesRoom(deck(makeId, 2).toSnapshot(), 0);
  const toRoom: { from: string; msg: ClientMessage<Op, SlidesPresence> }[] = [];
  const toClient = new Map<string, ServerMessage<Op, unknown, SlidesPresence>[]>();
  let rejects = 0;
  const list: Client[] = [];
  for (let i = 0; i < clients; i++) {
    const id = `c${i}`;
    toClient.set(id, []);
    room.join({ clientId: id, userId: `u${i}`, name: `User ${i}`, color: '#000000', canEdit: true });
    const client = createSlidesClient({ sessionId: `s${i}`, send: (msg) => toRoom.push({ from: id, msg: JSON.parse(JSON.stringify(msg)) }) });
    list.push(client);
    client.start();
  }
  const route = (out: Outgoing<Op, unknown, SlidesPresence>[]) => {
    for (const o of out) {
      if (o.msg.type === 'reject') rejects++;
      const copy = JSON.parse(JSON.stringify(o.msg)) as ServerMessage<Op, unknown, SlidesPresence>;
      if (o.to) toClient.get(o.to)!.push(copy);
      else for (const [id, q] of toClient) if (id !== o.except && room.isReady(id)) q.push(copy);
    }
  };
  const deliverRoom = () => {
    const m = toRoom.shift();
    if (m) route(room.receive(m.from, m.msg));
  };
  const deliverClient = (i: number) => {
    const m = toClient.get(`c${i}`)!.shift();
    if (m) list[i]!.receive(m as never);
  };
  for (let step = 0; step < steps; step++) {
    const r = random();
    const i = Math.floor(random() * clients);
    const client = list[i]!;
    if (r < 0.45 && client.state) {
      const op = randomOp(client.state, random, makeId);
      if (op) client.apply(op);
    } else if (r < 0.75) deliverRoom();
    else deliverClient(i);
  }
  for (let guard = 0; guard < 100_000 && (toRoom.length || [...toClient.values()].some((q) => q.length)); guard++) {
    deliverRoom();
    for (let i = 0; i < clients; i++) while (toClient.get(`c${i}`)!.length) deliverClient(i);
  }
  return { room, clients: list, rejects };
}

describe('PresentationRoom simulation', () => {
  it('converges with no refused batches across many random sessions', { timeout: 300_000 }, () => {
    // SLIDES_FUZZ_SEEDS raises the count for a longer local run.
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
    const seeds = Number(env.SLIDES_FUZZ_SEEDS ?? 30);
    for (let seed = 1; seed <= seeds; seed++) {
      const { room, clients, rejects } = simulate(seed, 4, 400);
      const expected = snap(room.state);
      for (const c of clients) expect(snap(c.state!)).toBe(expected);
      expect(rejects).toBe(0);
      // Clients send one batch per round trip, so revisions count batches, not ops.
      expect(room.revision).toBeGreaterThan(10);
      expect(isWellFormedSnapshot(room.state.toSnapshot())).toBe(true);
    }
  });
});

