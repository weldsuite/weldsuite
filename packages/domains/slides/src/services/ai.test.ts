import { describe, expect, it } from 'vitest';
import { PARA } from '@weldsuite/docs-engine';
import { applyOp, batch, bulletContent, outline, parseDeckSpec, presentationFromSpec, textStoryId, validateOp, type Presentation } from '@weldsuite/slides-engine';
import { aiApply, extractJson, relayoutSlide, replaceStory, specFromAnswer } from './ai';

let n = 0;
const makeId = () => `a${(++n).toString(36).padStart(5, '0')}`;

function deck(): Presentation {
  return presentationFromSpec(
    parseDeckSpec({
      slides: [
        { layout: 'title', title: 'Kick-off', subtitle: 'Project Atlas' },
        { title: 'Plan', bullets: ['Discover', { text: 'Interviews', level: 1 }, 'Build'] },
      ],
    })!,
    { makeId },
  );
}

describe('extractJson', () => {
  it('reads a bare answer, a fenced one and one inside prose', () => {
    expect(extractJson('{"slides":[]}')).toEqual({ slides: [] });
    expect(extractJson('  [{"title":"A"}]  ')).toEqual([{ title: 'A' }]);
    expect(extractJson('Sure:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('```\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJson('Here it is {"a":"has } and { inside","b":[1,2]} as asked.')).toEqual({ a: 'has } and { inside', b: [1, 2] });
    // A broken brace first, then the real object.
    expect(extractJson('Note {not json} then {"ok":true}')).toEqual({ ok: true });
  });

  it('gives null when there is no object', () => {
    expect(extractJson('I cannot help with that.')).toBeNull();
    expect(extractJson('"just a string"')).toBeNull();
    expect(extractJson('42')).toBeNull();
    expect(extractJson('{"unterminated": ')).toBeNull();
  });

  it('reads the first fenced block that holds an object and skips an unclosed fence', () => {
    expect(extractJson('```text\nnot json\n```\nthen\n```json\n{"b":2}\n```')).toEqual({ b: 2 });
    expect(extractJson('```json\n{"c":3}\n```\n```')).toEqual({ c: 3 });
    expect(extractJson('```json\n{"d":4}')).toEqual({ d: 4 });
  });

  it('stays fast on an answer full of fences', () => {
    const started = performance.now();
    expect(extractJson('```'.repeat(20_000))).toBeNull();
    expect(extractJson(`\`\`\`json\n${'x'.repeat(100_000)}`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('specFromAnswer', () => {
  it('takes a slides array as a deck, and drops pictures', () => {
    const spec = specFromAnswer('[{"title":"A","image":{"src":"https://example.com/a.png"}},{"image":{"src":"https://example.com/b.png"}}]');
    expect(spec?.slides).toEqual([{ title: 'A' }]);
    expect(specFromAnswer('{"slides":[{"image":{"src":"https://example.com/b.png"}}]}')).toBeNull();
    expect(specFromAnswer('{"slides":"nope"}')).toBeNull();
  });
});

describe('replaceStory', () => {
  it('fills an empty story and gives its last paragraph the last level', () => {
    const p = deck();
    const slide = p.slides()[1]!;
    const body = p.elements(slide.id).find((e) => e.placeholder?.type === 'obj')!;
    const story = textStoryId(body.id);
    const ops = replaceStory(p, story, bulletContent([{ text: 'One' }, { text: 'Two', level: 1 }]));
    const op = batch(ops);
    expect(validateOp(p, op)).toBeNull();
    applyOp(p, op);
    expect(p.text.stories.get(story)!.text()).toBe(`One\nTwo${PARA}`);
    expect(JSON.stringify(p.toSnapshot().text.stories[story])).toContain('lvl2');

    // Plain text after a levelled one: the level goes.
    applyOp(p, batch(replaceStory(p, story, { text: `Plain${PARA}` })));
    expect(p.text.stories.get(story)!.text()).toBe(`Plain${PARA}`);
    expect(JSON.stringify(p.toSnapshot().text.stories[story])).not.toContain('lvl');
    expect(replaceStory(p, 't:missing', { text: `x${PARA}` })).toEqual([]);
  });
});

describe('relayoutSlide', () => {
  it('makes a comparison a two-column slide when the slide has no headers, and a picture caption a content slide', () => {
    const p = deck();
    const slide = p.slides()[1]!;
    const two = batch(relayoutSlide(p, slide, { layout: 'comparison', bullets: [{ text: 'Discover' }], right: [{ text: 'Build' }] }));
    expect(validateOp(p, two)).toBeNull();
    applyOp(p, two);
    expect(p.effectiveLayout(p.get(slide.id, 'slide')!)?.type).toBe('twoObj');
    expect(outline(p)[1]!.body.map((b) => b.text)).toEqual(['Discover', 'Build']);

    const back = batch(relayoutSlide(p, p.get(slide.id, 'slide')!, { layout: 'pictureCaption' }));
    applyOp(p, back);
    expect(p.effectiveLayout(p.get(slide.id, 'slide')!)?.type).toBe('obj');
    // The second body was not empty: it stays on the slide.
    expect(p.elements(slide.id).filter((e) => e.placeholder?.type === 'obj')).toHaveLength(2);
  });

  it('removes empty placeholders the new layout does not have', () => {
    const p = deck();
    const slide = p.slides()[1]!;
    applyOp(p, batch(relayoutSlide(p, slide, { layout: 'twoContent' })));
    expect(p.elements(slide.id).filter((e) => e.placeholder?.type === 'obj')).toHaveLength(2);
    applyOp(p, batch(relayoutSlide(p, p.get(slide.id, 'slide')!, { layout: 'content' })));
    expect(p.elements(slide.id).filter((e) => e.placeholder?.type === 'obj')).toHaveLength(1);
    expect(outline(p)[1]!.body.map((b) => b.text)).toEqual(['Discover\nInterviews\nBuild']);
  });
});

describe('aiApply', () => {
  it('refuses an answer the deck cannot use, and a target that is gone', () => {
    const p = deck();
    expect(aiApply(p, { action: 'notes' }, 'no json')).toEqual({ ok: false, reason: 'invalid_answer' });
    expect(aiApply(p, { action: 'notes', slideIds: ['gone'] }, '{"slides":[]}')).toEqual({ ok: false, reason: 'no_slides' });
    expect(aiApply(p, { action: 'expand', elementIds: ['gone'] }, '{"slides":[]}')).toEqual({ ok: false, reason: 'no_text' });
    expect(aiApply(p, { action: 'design' }, '{"slides":[]}')).toEqual({ ok: true, op: null, summary: 'Changed the layout of 0 slides.', slides: [] });
  });
});
