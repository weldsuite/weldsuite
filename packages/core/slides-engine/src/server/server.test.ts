import { describe, expect, it } from 'vitest';
import { newPresentation } from '../model/defaults';
import { notesStoryId, textStoryId } from '../model/presentation';
import { applyOp } from '../ops/apply';
import { validateOp } from '../ops/validate';
import { isWellFormedSnapshot } from '../serialize/snapshot-shape';
import { applySpec, parseDeckSpec, presentationFromSpec } from '../spec/spec';
import { counterIds } from '../test-support';
import { audienceSnapshot, deckText, mediaRefs, outline, pollManifest, renderSlideSvg } from './audience';

const SPEC = {
  title: 'Quarterly review',
  slides: [
    { layout: 'title', title: 'Q3 review', subtitle: 'Sales team', notes: 'Welcome everyone' },
    { title: 'Highlights', bullets: ['Revenue up 12%', { text: 'EU grew fastest', level: 1 }, ''], notes: 'Pause here' },
    { title: 'Numbers', table: { rows: [['Region', 'Revenue'], ['EU', 120], ['US', 90]] } },
    { title: 'Your view', poll: { question: 'Which region next?', kind: 'single', options: ['Asia', 'LatAm'] } },
    { title: 'Team photo', image: { src: 'drive:file_123', alt: 'The team' } },
  ],
};

describe('deck specs', () => {
  it('keeps what is well formed and drops the rest', () => {
    expect(parseDeckSpec(null)).toBeNull();
    expect(parseDeckSpec({ slides: 'nope' })).toBeNull();
    expect(parseDeckSpec({ slides: [{}, 3] })).toBeNull();
    const spec = parseDeckSpec({
      slides: [
        { layout: 'bogus', title: '  Hi\u0000 ', bullets: [{ text: 'a', level: 9 }, 7] },
        { title: 'Poll', poll: { question: 'One option?', options: ['only'] } },
        { title: 'Rating', poll: { question: 'How was it?', kind: 'rating' } },
        { title: 'Bad image', image: { src: 'javascript:alert(1)' } },
      ],
    })!;
    expect(spec.slides[0]).toEqual({ title: 'Hi', bullets: [{ text: 'a', level: 4 }] });
    // A choice poll needs two options; a rating needs none.
    expect(spec.slides[1]!.poll).toBeUndefined();
    expect(spec.slides[2]!.poll).toEqual({ question: 'How was it?', kind: 'rating', options: [] });
    expect(spec.slides[3]!.image).toBeUndefined();
  });

  it('adds slides with an op the deck accepts', () => {
    const p = newPresentation({}, counterIds('n'));
    const spec = parseDeckSpec(SPEC)!;
    const { op, slides } = applySpec(p, spec, { makeId: counterIds('s') });
    expect(slides).toHaveLength(5);
    expect(validateOp(p, op)).toBeNull();
    applyOp(p, op);
    expect(isWellFormedSnapshot(p.toSnapshot())).toBe(true);
    expect(p.slides()).toHaveLength(6);
    expect(p.slides().slice(1).map((s) => s.id)).toEqual(slides);
  });

  it('makes a whole deck from a spec', () => {
    const p = presentationFromSpec(parseDeckSpec(SPEC)!, { makeId: counterIds('d') });
    expect(isWellFormedSnapshot(p.toSnapshot())).toBe(true);
    const o = outline(p);
    expect(o.map((s) => s.title)).toEqual(['Q3 review', 'Highlights', 'Numbers', 'Your view', 'Team photo']);
    expect(o[0]!.body.map((b) => b.text)).toEqual(['Sales team']);
    expect(o[1]!.body.map((b) => b.text)).toEqual(['Revenue up 12%\nEU grew fastest']);
    expect(o[1]!.notes).toBe('Pause here');
    expect(o[2]!.body[0]!.text).toBe('Region\tRevenue\nEU\t120\nUS\t90');
    expect(o[4]!.body.map((b) => b.text)).toContain('The team');
    expect(deckText(p)).toContain('# 2. Highlights\nRevenue up 12%');
    expect(deckText(p)).not.toContain('Pause here');
    expect(deckText(p, { notes: true })).toContain('Notes: Pause here');
  });
});

describe('server helpers', () => {
  function deck() {
    return presentationFromSpec(parseDeckSpec(SPEC)!, { makeId: counterIds('d') });
  }

  it('lists polls in show order, skipping hidden slides', () => {
    const p = deck();
    const polls = pollManifest(p);
    expect(polls).toHaveLength(1);
    expect(polls[0]).toMatchObject({ question: 'Which region next?', kind: 'single', names: 'off', results: 'live', slideId: p.slides()[3]!.id });
    expect(polls[0]!.options.map((o) => o.label)).toEqual(['Asia', 'LatAm']);
    applyOp(p, { type: 'set', id: p.slides()[3]!.id, patch: { hidden: true } });
    expect(pollManifest(p)).toEqual([]);
  });

  it('gives the audience no notes, comments or hidden slides', () => {
    const p = deck();
    const hidden = p.slides()[2]!;
    applyOp(p, { type: 'set', id: hidden.id, patch: { hidden: true } });
    const first = p.slides()[0]!;
    applyOp(p, { type: 'create', nodes: [{ id: 'c1', kind: 'comment', slide: first.id, x: 1, y: 1, thread: 'th1' }] });
    const snap = audienceSnapshot(p.toSnapshot());
    expect(isWellFormedSnapshot(snap)).toBe(true);
    expect(snap.nodes.some((n) => n.id === 'c1')).toBe(false);
    expect(snap.nodes.some((n) => n.id === hidden.id)).toBe(false);
    expect(snap.nodes.some((n) => n.kind === 'element' && n.owner === hidden.id)).toBe(false);
    expect(snap.text.stories[notesStoryId(first.id)]).toEqual({ text: '\n' });
    expect(snap.text.stories[notesStoryId(hidden.id)]).toBeUndefined();
    const table = p.paintOrder(hidden.id).find((e) => e.type === 'table')!;
    expect(snap.text.stories[textStoryId(table.id)]).toBeUndefined();
    expect(snap.text.tables[table.id]).toBeUndefined();
    expect(JSON.stringify(snap)).not.toContain('Welcome everyone');
  });

  it('lists the WeldDrive files a deck shows', () => {
    expect(mediaRefs(deck().toSnapshot())).toEqual(['file_123']);
  });

  it('renders a slide as SVG', () => {
    const p = deck();
    const svg = renderSlideSvg(p, 0, { width: 320 })!;
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('width="320"');
    expect(svg).toContain('height="180"');
    expect(svg).toContain('Q3 review');
    expect(renderSlideSvg(p, 99)).toBeNull();
    expect(renderSlideSvg(p, p.slides()[1]!.id)).toContain('Highlights');
  });
});
