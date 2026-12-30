import { describe, expect, it } from 'vitest';
import { ContentBuilder } from '../../model/builder';
import { DocModel } from '../../model/document';
import { BODY } from '../../model/objects';
import { applyOp } from '../../ops/apply';
import { concatBytes, fromLatin1, latin1 } from './bytes';
import { exportPdf } from './export-pdf';
import { hasPdfSource, readPdfSource } from './source';

function agreement(text = 'Umowa: Łukasz Wałęsa, 数, „ok” (1)'): DocModel {
  const doc = DocModel.create();
  const b = new ContentBuilder();
  b.addText('Agreement', { bold: true }).endParagraph({ style: 'heading1' });
  b.addText(text).endParagraph();
  applyOp(doc, { type: 'insert', story: BODY, at: 0, content: b.build() });
  return doc;
}

describe('the document kept in its PDF', () => {
  it('opens again as it was written, whatever the title', async () => {
    const doc = agreement();
    for (const title of [undefined, 'Agreement (final) >> draft', 'Umowa Ł']) {
      const bytes = await exportPdf(doc, { title, keepSource: true });
      expect(hasPdfSource(bytes)).toBe(true);
      expect(await readPdfSource(bytes)).toEqual(doc.toSnapshot());
    }
  });

  it('is only there when asked for', async () => {
    const bytes = await exportPdf(agreement());
    expect(hasPdfSource(bytes)).toBe(false);
    expect(await readPdfSource(bytes)).toBeNull();
  });

  it('carries nothing that was deleted, and no discussions', async () => {
    const doc = agreement('SECRET price');
    const at = doc.body.length - 'SECRET price'.length - 2;
    applyOp(doc, { type: 'delete', story: BODY, from: at, to: at + 7 });
    applyOp(doc, { type: 'patchComments', set: [{ id: 'c1' } as never] });
    const source = await readPdfSource(await exportPdf(doc, { keepSource: true }));
    expect(JSON.stringify(source)).not.toContain('SECRET');
    expect(source).not.toHaveProperty('comments');
  });

  it('is not read from a file another program saved after us, or a damaged one', async () => {
    const bytes = await exportPdf(agreement(), { keepSource: true });
    expect(await readPdfSource(concatBytes([bytes, latin1('9 0 obj\nnull\nendobj\nxref\n9 1\n0000000009 00000 n \nstartxref\n99\n%%EOF\n')]))).toBeNull();
    expect(await readPdfSource(bytes.subarray(0, bytes.length - 200))).toBeNull();
    const n = Number(/\/Private (\d+) 0 R/.exec(fromLatin1(bytes))![1]);
    const broken = bytes.slice();
    broken.fill(0, fromLatin1(bytes).indexOf(`\n${n} 0 obj\n`) + 60, fromLatin1(bytes).indexOf(`\n${n} 0 obj\n`) + 120);
    expect(await readPdfSource(broken)).toBeNull();
  });

  it('is refused when it is not a document we would accept', async () => {
    const doc = agreement();
    const bad = Object.assign(Object.create(Object.getPrototypeOf(doc)) as DocModel, doc, { toSnapshot: () => ({ version: 1, stories: {} }) });
    expect(await readPdfSource(await exportPdf(bad, { keepSource: true }))).toBeNull();
  });
});
