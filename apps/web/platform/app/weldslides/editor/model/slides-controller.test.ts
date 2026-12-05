import { describe, expect, it } from 'vitest';
import { newPresentation, type NewElement } from '@weldsuite/slides-engine';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import { alignBoxes, distributeBoxes, outerBox, resizeBox, snapBox, unionBox } from './geometry';
import { newShape, newTextBox, onlineVideo, plainContent } from './shapes';
import { parseClip } from './clipboard';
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
    const ok = parseClip(JSON.stringify({ v: 1, elements: [rect(), { nope: true }] }));
    expect(ok).toHaveLength(1);
    expect(parseClip(JSON.stringify({ v: 2, elements: [rect()] }))).toBeNull();
  });
});
