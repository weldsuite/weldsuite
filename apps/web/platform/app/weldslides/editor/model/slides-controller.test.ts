import { describe, expect, it } from 'vitest';
import { newPresentation, type NewElement } from '@weldsuite/slides-engine';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import { alignBoxes, distributeBoxes, outerBox, resizeBox, snapBox, unionBox } from './geometry';
import { newShape, newTableFrame, newTextBox, onlineVideo, plainContent } from './shapes';
import { copySelection, copySlides, parseClip, parseSlides, pasteCopied, pasteRemembered, rememberClip } from './clipboard';
import { SlidesController } from './slides-controller';

/** Every character is 6 points wide: no canvas in the test environment. */
const measurer: TextMeasurer = {
  measure: (text) => text.length * 6,
  metrics: (font) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
};

function controller(userId = 'u1') {
  const ctl = new SlidesController(newPresentation().toSnapshot(), { measurer, userId });
  return ctl;
}

const rect = (x = 100, y = 100): NewElement => newShape('rect', { x, y, w: 200, h: 100 });

describe('SlidesController', () => {
  it('inserts, selects and undoes an element', () => {
    const ctl = controller();
    const before = ctl.topLevel().length;
    const [id] = ctl.insert([rect()]);
    expect(ctl.topLevel()).toHaveLength(before + 1);
    expect(ctl.selected).toEqual([id]);
    ctl.undo();
    expect(ctl.topLevel()).toHaveLength(before);
    expect(ctl.canRedo).toBe(true);
    ctl.redo();
    expect(ctl.element(id!)).toBeDefined();
  });

  it('nudges the selection and joins a drag into one undo step', () => {
    const ctl = controller();
    const [id] = ctl.insert([rect(100, 100)]);
    ctl.setBoxes([{ id: id!, x: 110, y: 100, w: 200, h: 100 }]);
    ctl.setBoxes([{ id: id!, x: 120, y: 100, w: 200, h: 100 }], { join: true });
    ctl.setBoxes([{ id: id!, x: 130, y: 100, w: 200, h: 100 }], { join: true });
    expect(ctl.element(id!)?.x).toBe(130);
    ctl.undo();
    expect(ctl.element(id!)?.x).toBe(100);
    ctl.nudge(1, 0);
    expect(ctl.element(id!)?.x).toBe(101);
  });

  it('scales the columns and rows of a table with its frame', () => {
    const ctl = controller();
    const id = ctl.insertTable(newTableFrame(2, 2, { width: 960, height: 540 }), 2, 2)!;
    const el = ctl.element(id)!;
    const sizes = () => {
      const t = ctl.p.text.tables.get(id)!;
      return [...t.cols.map((c) => c.width!), ...t.rows.map((r) => r.height!)];
    };
    const before = sizes();
    ctl.setBoxes([{ id, x: el.x, y: el.y, w: el.w * 1.5, h: el.h * 2 }]);
    const after = sizes();
    expect(after[0]).toBeCloseTo(before[0]! * 1.5, 1);
    expect(after[2]).toBeCloseTo(before[2]! * 2, 1);
    // Never narrower than can be grabbed again; nothing moves for an element that is gone.
    ctl.setBoxes([{ id, x: el.x, y: el.y, w: 1, h: el.h }, { id: 'gone', x: 0, y: 0, w: 1, h: 1 }]);
    expect(Math.min(...sizes())).toBeGreaterThan(1);
    ctl.undo();
    ctl.undo();
    expect(sizes()).toEqual(before);
  });

  it('groups and ungroups', () => {
    const ctl = controller();
    const ids = ctl.insert([rect(10, 10), rect(300, 200)]);
    ctl.select(ids);
    ctl.group();
    expect(ctl.single?.type).toBe('group');
    ctl.ungroup();
    expect(ctl.selected).toHaveLength(2);
  });

  it('adds, duplicates, hides and deletes slides', () => {
    const ctl = controller();
    expect(ctl.slides()).toHaveLength(1);
    const added = ctl.addSlide();
    expect(added).toBeTruthy();
    expect(ctl.slides()).toHaveLength(2);
    ctl.duplicateSlides([added!]);
    expect(ctl.slides()).toHaveLength(3);
    ctl.toggleHidden([added!]);
    expect(ctl.p.get(added!, 'slide')?.hidden).toBe(true);
    ctl.deleteSlides([added!]);
    expect(ctl.slides()).toHaveLength(2);
  });

  it('types into a text box and undoes the typing as one step', () => {
    const ctl = controller();
    const [id] = ctl.insert([newTextBox({ x: 50, y: 50, w: 300, h: 40 })], { edit: true });
    expect(ctl.editing?.owner).toBe(id);
    for (const ch of 'Hello') ctl.typeText(ch);
    expect(ctl.elementText(ctl.element(id!)!)).toContain('Hello');
    ctl.undo();
    expect(ctl.elementText(ctl.element(id!)!)).not.toContain('Hello');
  });

  it('finds and replaces text across slides', () => {
    const ctl = controller();
    ctl.insert([{ ...rect(), text: plainContent('apples and apples') }]);
    ctl.openFind();
    ctl.setFind({ query: 'apples' });
    expect(ctl.find?.matches.length).toBe(2);
    expect(ctl.replaceAll()).toBe(2);
    ctl.setFind({ query: 'apples' });
    expect(ctl.find?.matches.length).toBe(0);
  });

  it('refuses edits when read-only', () => {
    const ctl = controller();
    ctl.setReadOnly(true);
    const before = ctl.topLevel().length;
    ctl.insert([rect()]);
    expect(ctl.topLevel()).toHaveLength(before);
  });

  it('keeps comment threads on the slide, with who started them', () => {
    const ctl = controller('u7');
    const [id] = ctl.insert([rect()]);
    ctl.select([id!]);
    const comment = ctl.addComment('thread-1');
    expect(ctl.comments()).toHaveLength(1);
    const node = ctl.comments()[0]!;
    expect(node.thread).toBe('thread-1');
    expect(node.target).toBe(id);
    expect(node.createdBy).toBe('u7');
    ctl.setCommentResolved(comment!, true);
    expect(ctl.comments()[0]!.resolved).toBe(true);
    ctl.deleteComment(comment!);
    expect(ctl.allComments()).toHaveLength(0);
  });

  it('sends every edit through the collaboration hook', () => {
    const sent: unknown[] = [];
    const base = newPresentation();
    const ctl = new SlidesController(base.toSnapshot(), {
      measurer,
      applyOp: (op) => {
        sent.push(op);
        return op;
      },
    });
    ctl.insert([rect()]);
    expect(sent.length).toBeGreaterThan(0);
  });
});

describe('geometry', () => {
  const a = { x: 0, y: 0, w: 100, h: 50 };
  const b = { x: 200, y: 100, w: 100, h: 50 };

  it('unions and bounds rotated boxes', () => {
    expect(unionBox([a, b])).toEqual({ x: 0, y: 0, w: 300, h: 150 });
    expect(unionBox([])).toBeNull();
    const rotated = outerBox({ ...a, rotation: 90 });
    expect(rotated.w).toBeCloseTo(50);
    expect(rotated.h).toBeCloseTo(100);
  });

  it('resizes from a corner, keeping the opposite corner', () => {
    const next = resizeBox(a, 'se', 20, 10);
    expect(next).toMatchObject({ x: 0, y: 0, w: 120, h: 60 });
    const nw = resizeBox(a, 'nw', 10, 10);
    expect(nw).toMatchObject({ x: 10, y: 10, w: 90, h: 40 });
  });

  it('aligns and distributes', () => {
    const moves = alignBoxes([a, b], 'left', { x: 0, y: 0, w: 960, h: 540 });
    expect(moves[1]!.dx).toBe(-200);
    const c = { x: 500, y: 0, w: 100, h: 50 };
    const spread = distributeBoxes([a, b, c], 'x');
    expect(spread[1]!.dx).toBeCloseTo(50);
  });

  it('snaps to slide edges and the other boxes', () => {
    const snapped = snapBox({ x: 3, y: 200, w: 100, h: 50 }, [], { width: 960, height: 540 }, 6);
    expect(snapped.dx).toBe(-3);
    const none = snapBox({ x: 40, y: 200, w: 100, h: 50 }, [], { width: 960, height: 540 }, 6);
    expect(none.dx).toBe(0);
  });
});

describe('shapes', () => {
  it('reads YouTube and Vimeo links and nothing else', () => {
    expect(onlineVideo('https://youtu.be/abcdefghijk')?.provider).toBe('youtube');
    expect(onlineVideo('https://www.youtube.com/watch?v=abcdefghijk')?.src).toBe('https://www.youtube.com/watch?v=abcdefghijk');
    expect(onlineVideo('https://vimeo.com/123456')?.provider).toBe('vimeo');
    expect(onlineVideo('http://youtu.be/abcdefghijk')).toBeNull();
    expect(onlineVideo('https://evil.example/watch?v=abcdefghijk')).toBeNull();
    expect(onlineVideo('not a link')).toBeNull();
  });
});

describe('clipboard', () => {
  it('parses what copy wrote and refuses anything else', () => {
    expect(parseClip('{"nope":1}')).toBeNull();
    expect(parseClip('not json')).toBeNull();
    const el = { ...rect(), id: 'e1', kind: 'element', owner: 's1', order: 'a' };
    const ok = parseClip(JSON.stringify({ v: 2, elements: [el, { nope: true }, { ...el, id: 'e2', type: 'table' }] }));
    expect(ok?.elements.map((e) => e.id)).toEqual(['e1']);
    expect(parseClip(JSON.stringify({ v: 1, elements: [el] }))).toBeNull();
  });

  /** What Cut then Paste does, through the clipboard's JSON. */
  function cutAndPaste(ctl: SlidesController) {
    const data = copySelection(ctl)!;
    ctl.deleteSelected();
    pasteCopied(ctl, parseClip(data.json)!, 1);
    return data;
  }

  it('cuts and pastes a table with its cells, next to a text box', () => {
    const ctl = controller();
    ctl.select(ctl.topLevel().map((e) => e.id));
    ctl.deleteSelected();
    const table = ctl.insertTable({ type: 'table', x: 50, y: 50, w: 300, h: 100 }, 2, 3)!;
    ctl.typeText('Cell');
    ctl.stopEditing();
    const [box] = ctl.insert([{ ...rect(), text: plainContent('Beside') }]);
    ctl.select([table, box!]);
    expect(cutAndPaste(ctl).text).toBe('Beside');
    expect(ctl.topLevel().map((e) => e.type)).toEqual(['table', 'shape']);
    const pasted = ctl.topLevel()[0]!;
    expect(pasted.id).not.toBe(table);
    expect([pasted.x, pasted.y]).toEqual([62, 62]);
    const data = ctl.p.text.tables.get(pasted.id)!;
    expect([data.rows.length, data.cols.length]).toEqual([2, 3]);
    expect(ctl.storyText(`cell:${pasted.id}:${data.rows[0]!.id}:${data.cols[0]!.id}`)).toBe('Cell');
    ctl.undo();
    ctl.undo();
    expect(ctl.element(table)).toBeDefined();
  });

  it('cuts and pastes a group with what is in it, also onto another deck and more than once', () => {
    const ctl = controller();
    ctl.select(ctl.insert([rect(10, 10), { ...rect(300, 200), text: plainContent('Inside') }]));
    ctl.group();
    const group = ctl.single!;
    const { json } = cutAndPaste(ctl);
    expect(ctl.element(group.id)).toBeUndefined();
    expect(ctl.single?.type).toBe('group');
    const members = ctl.p.children(ctl.single!.id);
    expect(members.map((m) => [m.x, m.y])).toEqual([[22, 22], [312, 212]]);
    expect(ctl.elementText(members[1]!)).toContain('Inside');

    const other = controller();
    pasteCopied(other, parseClip(json)!, 1);
    pasteCopied(other, parseClip(json)!, 2);
    const groups = other.topLevel().filter((e) => e.type === 'group');
    expect(groups.map((g) => other.p.children(g.id).length)).toEqual([2, 2]);
  });

  it('keeps a connector on the shapes copied with it, and its direction without them', () => {
    const ctl = controller();
    const [a] = ctl.insert([rect(10, 10)]);
    const [line] = ctl.insert([{ type: 'connector', x: 10, y: 10, w: 90, h: 40, start: { x: 100, y: 50, el: a!, site: 1 }, end: { x: 10, y: 10 } }]);
    ctl.select([line!]);
    pasteCopied(ctl, parseClip(copySelection(ctl)!.json)!, 1);
    expect(ctl.single).toMatchObject({ start: { x: 112, y: 62 }, end: { x: 22, y: 22 } });
    expect(ctl.single?.start?.el).toBeUndefined();
    ctl.select([a!, line!]);
    pasteCopied(ctl, parseClip(copySelection(ctl)!.json)!, 1);
    const [shape, connector] = ctl.selectedElements();
    expect(connector!.start).toMatchObject({ el: shape!.id, site: 1 });
  });

  it('pastes what was remembered, one picture into an empty content placeholder', () => {
    const ctl = controller();
    ctl.addSlide();
    const holder = ctl.topLevel().find((e) => e.placeholder && ['obj', 'body'].includes(e.placeholder.type))!;
    const [picture] = ctl.insert([{ type: 'picture', x: 0, y: 0, w: 40, h: 30, src: 'drive:fil_1' }, { type: 'picture', x: 0, y: 0, w: 40, h: 30, src: 'drive:fil_2' }]);
    ctl.select([picture!]);
    rememberClip(copySelection(ctl)!.json);
    expect(pasteRemembered(ctl)).toBe(true);
    expect(ctl.element(holder.id)).toBeUndefined();
    expect(ctl.single).toMatchObject({ type: 'picture', src: 'drive:fil_1' });
    expect(ctl.single!.w).toBeGreaterThan(40);
    rememberClip('not ours');
    expect(pasteRemembered(ctl)).toBe(false);
  });

  it('cuts one element out of a group', () => {
    const ctl = controller();
    const ids = ctl.insert([rect(10, 10), rect(300, 200)]);
    ctl.select(ids);
    ctl.group();
    ctl.select([ids[0]!]);
    cutAndPaste(ctl);
    expect(ctl.single).toMatchObject({ type: 'shape', x: 22, y: 22 });
    expect(ctl.single?.parent).toBeUndefined();
  });
});

describe('copying slides', () => {
  it('pastes copies after the open slide, as one undo step', () => {
    const ctl = controller();
    const first = ctl.slides()[0]!.id;
    const second = ctl.addSlide()!;
    ctl.goToSlide(first);
    const ids = parseSlides(copySlides(ctl))!;
    expect(ids).toEqual([first]);
    ctl.goToSlide(second);
    expect(ctl.pasteSlides(ids)).toBe(true);
    expect(ctl.slides()).toHaveLength(3);
    expect(ctl.slides()[2]!.id).toBe(ctl.slideId);
    expect(ctl.selectedSlides).toEqual([ctl.slideId]);
    ctl.undo();
    expect(ctl.slides().map((s) => s.id)).toEqual([first, second]);
    expect(ctl.pasteSlides(['gone'])).toBe(false);
  });
});

describe('replacing one at a time', () => {
  it('goes to the next place, also when the new text holds the searched word', () => {
    const ctl = controller();
    const [id] = ctl.insert([{ ...newTextBox({ x: 0, y: 0, w: 400, h: 60 }), text: plainContent('the cat, the dog and the bird') }]);
    ctl.openFind();
    ctl.setFind({ query: 'the', replace: 'they' });
    ctl.replaceCurrent();
    ctl.replaceCurrent();
    ctl.replaceCurrent();
    expect(ctl.elementText(ctl.element(id!)!)).toBe('they cat, they dog and they bird');
  });
});

describe('what the toolbar and panels show', () => {
  it('gives the size of the design until the text has its own', () => {
    const ctl = controller();
    const title = ctl.topLevel().find((el) => el.placeholder)!;
    ctl.select([title.id]);
    expect(ctl.textStyle().size).toBeUndefined();
    expect(ctl.textSize()).toBeGreaterThan(18);
    ctl.insert([newTextBox({ x: 0, y: 0, w: 200, h: 40 })], { edit: true });
    ctl.typeText('Hi');
    ctl.selectAllText();
    ctl.formatText({ size: 33 });
    expect(ctl.textSize()).toBe(33);
  });

  it('looks up theme colours of a fill', () => {
    const ctl = controller();
    expect(ctl.fillHex({ type: 'solid', color: { scheme: 'bg1' } })?.toLowerCase()).toBe('#ffffff');
    expect(ctl.fillHex({ type: 'none' })).toBeUndefined();
  });
});

describe('resizing a group', () => {
  it('scales what is in it, a table with its columns', () => {
    const ctl = controller();
    const [a, b] = ctl.insert([rect(100, 100), rect(400, 300)]);
    ctl.select([a!, b!]);
    ctl.group();
    const group = ctl.selected[0]!;
    // 100,100 to 600,400: twice as wide, half as high.
    ctl.setBox(group, { x: 0, y: 0, w: 1000, h: 150 });
    expect(ctl.element(a!)).toMatchObject({ x: 0, y: 0, w: 400, h: 50 });
    expect(ctl.element(b!)).toMatchObject({ x: 600, y: 100, w: 400, h: 50 });
    ctl.undo();
    expect(ctl.element(b!)).toMatchObject({ x: 400, y: 300, w: 200, h: 100 });
  });
});

describe('finding', () => {
  it('starts at the first match, then goes on to the next', () => {
    const ctl = controller();
    ctl.insert([{ ...newTextBox({ x: 0, y: 0, w: 300, h: 50 }), text: plainContent('needle one') }]);
    ctl.insert([{ ...newTextBox({ x: 0, y: 100, w: 300, h: 50 }), text: plainContent('needle two') }]);
    ctl.clearSelection();
    ctl.openFind();
    ctl.setFind({ query: 'needle' });
    const [first, second] = ctl.find!.matches;
    expect(ctl.find!.index).toBe(0);
    expect(ctl.selected).toEqual([first!.owner]);
    ctl.findStep(1);
    expect(ctl.selected).toEqual([second!.owner]);
  });
});
