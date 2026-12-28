import { describe, expect, it, vi } from 'vitest';
import { BODY, MetricsMeasurer, caretAt, cellStoryAt, insertTable } from '@weldsuite/docs-engine';
import { FRAGMENT_TYPE, pastedImages } from './clipboard';
import { DocController } from './doc-controller';

/** "Heading", a 2 by 2 table with a word in its first two cells, and "After it". */
function withTable() {
  const ctl = new DocController(null, { onOp: vi.fn(), measurer: new MetricsMeasurer() });
  ctl.type('Heading');
  ctl.enter();
  ctl.enter();
  ctl.type('After it');
  ctl.setSelection(caretAt(BODY, 8));
  ctl.apply(insertTable(ctl.doc, ctl.selection, 2, 2));
  const [table] = [...ctl.doc.tables.keys()];
  ['one', 'two'].forEach((word, col) => {
    ctl.setSelection(caretAt(cellStoryAt(ctl.doc, table!, 0, col)!, 0));
    ctl.type(word);
  });
  return ctl;
}

describe('a table among the text', () => {
  it('has its words counted', () => {
    const ctl = withTable();
    expect(ctl.stats()).toMatchObject({ words: 5, paragraphs: 4 });
    ctl.setSelection({ story: BODY, anchor: 0, head: ctl.doc.body.length - 1 });
    expect(ctl.stats(true).words).toBe(5);
  });

  it('is selected whole on the way down and up with Shift', () => {
    const ctl = withTable();
    const table = ctl.doc.body.text().indexOf('\ufffc');
    const length = ctl.doc.body.length;
    ctl.setSelection(caretAt(BODY, 0));
    for (let i = 0; i < 4; i++) ctl.move(1, 'line', true);
    expect(ctl.selection).toMatchObject({ story: BODY, anchor: 0 });
    expect(ctl.selection.head).toBeGreaterThan(table + 1);

    ctl.setSelection(caretAt(BODY, length - 1));
    for (let i = 0; i < 4; i++) ctl.move(-1, 'line', true);
    expect(ctl.selection).toMatchObject({ story: BODY, anchor: length - 1 });
    expect(ctl.selection.head).toBeLessThan(table);
  });
});

describe('pasted pictures', () => {
  const data = (text: Record<string, string>, ...files: File[]) => ({ files: files as unknown as FileList, getData: (type: string) => text[type] ?? '' });
  const png = new File(['x'], 'shot.png', { type: 'image/png' });

  it('are a screenshot or a copied image, not the picture that comes with cells or text', () => {
    expect(pastedImages(data({}, png))).toEqual([png]);
    expect(pastedImages(data({ 'text/html': '<img src="https://example.com/a.png">' }, png))).toEqual([png]);
    expect(pastedImages(data({ 'text/plain': 'a\tb' }, png))).toEqual([]);
    expect(pastedImages(data({ [FRAGMENT_TYPE]: '{}' }, png))).toEqual([]);
    expect(pastedImages(data({}, new File(['x'], 'a.pdf', { type: 'application/pdf' })))).toEqual([]);
  });
});
