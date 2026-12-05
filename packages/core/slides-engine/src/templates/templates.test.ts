import { describe, expect, it } from 'vitest';
import { applyBrandKit, brandColors } from '../brand/brand';
import { DEFAULT_COLORS, newPresentation } from '../model/defaults';
import { applyOp } from '../ops/apply';
import { isNoop } from '../ops/types';
import { validateOp } from '../ops/validate';
import { isWellFormedSnapshot } from '../serialize/snapshot-shape';
import { outline, pollManifest, renderSlideSvg } from '../server/audience';
import { counterIds } from '../test-support';
import { TEMPLATES, TEMPLATE_CATEGORY_IDS, TEMPLATE_IDS, isTemplateId, templatePresentation, templateTextKeys, templateTextPath } from './templates';

/** Texts as a caller passes them: here each key's own name, upper-cased, with two lines for bodies. */
function textsFor(keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    keys.map((k) => {
      const K = k.toUpperCase();
      if (/Options$/.test(k)) return [k, `${K} A\n${K} B`];
      return [k, /Body|Right|In$|Out$/.test(k) ? `${K} A\n- ${K} B\n${K} C` : K];
    }),
  );
}

const KIT = { colors: { accent1: 'ff0000', dk1: '010203', lt2: 'nope' as string }, fonts: { heading: 'Georgia', body: '  ' } };

describe('brand kits', () => {
  it('maps colours onto theme slots and fonts onto every theme', () => {
    const p = newPresentation({}, counterIds('b'));
    const op = applyBrandKit(p, KIT);
    expect(validateOp(p, op)).toBeNull();
    applyOp(p, op);
    const theme = p.themes()[0]!;
    expect(theme.colors).toEqual({ ...DEFAULT_COLORS, accent1: 'FF0000', dk1: '010203' });
    // A blank body font keeps the theme's.
    expect(theme.fonts).toEqual({ heading: 'Georgia', body: 'Inter' });
    expect(isWellFormedSnapshot(p.toSnapshot())).toBe(true);
    // Applied again, nothing changes.
    expect(isNoop(applyBrandKit(p, KIT))).toBe(true);
  });

  it('ignores malformed colours', () => {
    expect(brandColors(DEFAULT_COLORS, { accent2: '#123456', accent3: 'abcdef' })).toEqual({ ...DEFAULT_COLORS, accent3: 'ABCDEF' });
  });
});

describe('templates', () => {
  it('lists every template once, in a contract category, with its text keys', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual([...TEMPLATE_IDS]);
    for (const t of TEMPLATES) {
      expect(TEMPLATE_CATEGORY_IDS).toContain(t.category);
      expect(t.nameKey).toBe(`templates.${t.id}.name`);
      expect(t.textKeys.length).toBeGreaterThanOrEqual(4);
      expect(t.textKeys).toEqual(templateTextKeys(t.id));
      expect(new Set(t.textKeys).size).toBe(t.textKeys.length);
      expect(t.textKeys).not.toContain('name');
    }
    expect(templateTextPath('report', 'title')).toBe('templates.report.title');
    expect(isTemplateId('pitchDeck')).toBe(true);
    expect(isTemplateId('nope')).toBe(false);
  });

  it.each(TEMPLATE_IDS)('%s makes a well-formed deck from the texts it is given', (id) => {
    const info = TEMPLATES.find((t) => t.id === id)!;
    const texts = textsFor(info.textKeys);
    const p = templatePresentation(id, { texts, name: 'Name', makeId: counterIds('t') });
    const snapshot = p.toSnapshot();
    expect(isWellFormedSnapshot(snapshot)).toBe(true);
    expect(p.version).toBe(0);
    expect(p.themes()[0]!.name).toBe('Name');

    // Every text it asked for is on a slide, and nothing else is.
    const all = JSON.stringify(outline(p)) + JSON.stringify(pollManifest(p));
    for (const key of info.textKeys) expect(all).toContain(key.toUpperCase());
    const o = outline(p);
    expect(o[0]!.title).toBe('TITLE');
    expect(o[0]!.body.map((b) => b.text)).toEqual(['SUBTITLE']);
    for (const slide of o) for (const b of slide.body) expect(b.text).not.toMatch(/[a-z]{4,}/);

    // Dark templates point the background at the dark slots.
    const master = p.masters()[0]!;
    expect(!!master.colorMap).toBe(info.dark);
    expect(renderSlideSvg(p, 0, { width: 480 })).toContain('<svg');
  });

  it('indents "- " lines and leaves missing texts empty', () => {
    const p = templatePresentation('plainLight', { texts: { title: 'Hello', contentBody: 'One\n- Two\n\n' }, makeId: counterIds('m') });
    const o = outline(p);
    expect(o.map((s) => s.title)).toEqual(['Hello', '']);
    expect(o[0]!.body).toEqual([]);
    expect(o[1]!.body.map((b) => b.text)).toEqual(['One\nTwo']);
  });

  it('draws the accent band on the master and takes the brand kit and slide size', () => {
    const p = templatePresentation('pitchDeck', { texts: {}, width: 720, height: 540, brandKit: KIT, makeId: counterIds('k') });
    expect(p.props).toMatchObject({ width: 720, height: 540 });
    const band = p.elements(p.masters()[0]!.id).find((e) => !e.placeholder)!;
    expect(band).toMatchObject({ geometry: 'rect', x: 0, y: 0, h: 540, fill: { type: 'solid', color: { scheme: 'accent1' } } });
    expect(p.themes()[0]!.colors.accent1).toBe('FF0000');
    expect(p.themes()[0]!.fonts.heading).toBe('Georgia');
    expect(isWellFormedSnapshot(p.toSnapshot())).toBe(true);
  });

  it('makes polls only when the texts give a question (and options for a choice)', () => {
    const keys = templateTextKeys('workshop');
    const full = templatePresentation('workshop', { texts: textsFor(keys), makeId: counterIds('w') });
    expect(pollManifest(full)).toEqual([expect.objectContaining({ question: 'POLLQUESTION', kind: 'single' })]);
    expect(pollManifest(full)[0]!.options.map((o) => o.label)).toEqual(['POLLOPTIONS A', 'POLLOPTIONS B']);
    const none = templatePresentation('workshop', { texts: { pollQuestion: 'Q?' }, makeId: counterIds('x') });
    expect(pollManifest(none)).toEqual([]);
    const rating = templatePresentation('allHands', { texts: { pollQuestion: 'How was it?' }, makeId: counterIds('r') });
    expect(pollManifest(rating)).toEqual([expect.objectContaining({ kind: 'rating' })]);
  });

  it('refuses an unknown template', () => {
    expect(() => templatePresentation('nope' as never, { texts: {} })).toThrow('Unknown template');
  });
});
