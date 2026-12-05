import { describe, expect, it } from 'vitest';
import { applyOp, newPresentation, type CommentNode, type Presentation } from '@weldsuite/slides-engine';
import { isCommentersOp } from './comment-access';

let n = 0;
const makeId = () => `c${(++n).toString(36).padStart(4, '0')}`;

function deck(): { p: Presentation; slide: string } {
  const p = newPresentation({}, makeId);
  const slide = p.slides()[0]!.id;
  applyOp(p, { type: 'create', nodes: [pin('mine', 'carl', slide), pin('theirs', 'alice', slide)] });
  return { p, slide };
}

function pin(id: string, by: string, slide: string): CommentNode {
  return { id, kind: 'comment', slide, x: 1, y: 2, thread: `t_${id}`, createdBy: by };
}

describe('isCommentersOp', () => {
  it('lets a commenter start pins in their own name only', () => {
    const { p, slide } = deck();
    expect(isCommentersOp({ type: 'create', nodes: [pin('new', 'carl', slide)] }, 'carl', p)).toBe(true);
    expect(isCommentersOp({ type: 'create', nodes: [pin('new', 'alice', slide)] }, 'carl', p)).toBe(false);
    const slideNode = { id: 'sx', kind: 'slide' as const, layout: p.allLayouts()[0]!.id, order: 'z' };
    expect(isCommentersOp({ type: 'create', nodes: [slideNode] }, 'carl', p)).toBe(false);
    expect(isCommentersOp({ type: 'create', nodes: [pin('new', 'carl', slide)], text: { [`n:${slide}`]: { text: 'x\n' } } }, 'carl', p)).toBe(false);
  });

  it('lets them move and delete their own pins, and resolve anyone’s', () => {
    const { p } = deck();
    expect(isCommentersOp({ type: 'set', id: 'mine', patch: { x: 5, y: 6, resolved: true } }, 'carl', p)).toBe(true);
    expect(isCommentersOp({ type: 'set', id: 'mine', patch: { thread: 'other' } }, 'carl', p)).toBe(false);
    expect(isCommentersOp({ type: 'set', id: 'theirs', patch: { resolved: true } }, 'carl', p)).toBe(true);
    expect(isCommentersOp({ type: 'set', id: 'theirs', patch: { x: 9 } }, 'carl', p)).toBe(false);
    expect(isCommentersOp({ type: 'delete', ids: ['mine'] }, 'carl', p)).toBe(true);
    expect(isCommentersOp({ type: 'delete', ids: ['theirs'] }, 'carl', p)).toBe(false);
    // Gone meanwhile: the op does nothing.
    expect(isCommentersOp({ type: 'set', id: 'gone', patch: { x: 1 } }, 'carl', p)).toBe(true);
    expect(isCommentersOp({ type: 'delete', ids: ['gone'] }, 'carl', p)).toBe(true);
  });

  it('refuses everything that is not a pin, and a batch with anything refused', () => {
    const { p, slide } = deck();
    expect(isCommentersOp({ type: 'set', id: slide, patch: { hidden: true } }, 'carl', p)).toBe(false);
    expect(isCommentersOp({ type: 'setProps', patch: { loop: true } }, 'carl', p)).toBe(false);
    expect(isCommentersOp({ type: 'text', op: { type: 'insert', story: `n:${slide}`, at: 0, content: { text: 'x' } } }, 'carl', p)).toBe(false);
    expect(isCommentersOp({ type: 'delete', ids: [slide] }, 'carl', p)).toBe(false);
    expect(
      isCommentersOp(
        {
          type: 'batch',
          ops: [
            { type: 'create', nodes: [pin('new', 'carl', slide)] },
            { type: 'set', id: 'new', patch: { x: 3 } },
          ],
        },
        'carl',
        p,
      ),
    ).toBe(true);
    expect(
      isCommentersOp(
        {
          type: 'batch',
          ops: [
            { type: 'create', nodes: [pin('new', 'carl', slide)] },
            { type: 'set', id: slide, patch: { hidden: true } },
          ],
        },
        'carl',
        p,
      ),
    ).toBe(false);
  });
});
