import { describe, expect, it } from 'vitest';
import { fromLatin1, latin1 } from './bytes';
import { ContentStream } from './content';
import { PdfGraphics, clipPath, pathOps, type PdfPathCmd } from './graphics';
import { PdfWriter, ref } from './pdf-writer';
import { PdfDict, PdfName, PdfReader, PdfRef } from './test-reader';

const SQUARE: PdfPathCmd[] = [['M', 10, 10], ['L', 110, 10], ['L', 110, 110], ['L', 10, 110], ['Z']];

async function onePage(draw: (c: ContentStream, g: PdfGraphics) => Promise<void>): Promise<{ pdf: PdfReader; content: string; resources: PdfDict }> {
  const pdf = new PdfWriter();
  const catalog = pdf.alloc();
  const pages = pdf.alloc();
  const resources = pdf.alloc();
  const g = new PdfGraphics(pdf, resources);
  const c = new ContentStream(200);
  await draw(c, g);
  const contents = await pdf.stream('', latin1(c.text));
  const page = pdf.add(`<< /Type /Page /Parent ${ref(pages)} /MediaBox [0 0 200 200] /Resources ${ref(resources)} /Contents ${ref(contents)} >>`);
  const e = g.entries();
  pdf.set(resources, `<< /ExtGState << ${e.extGState.join(' ')} >> /Shading << ${e.shading.join(' ')} >> /XObject << ${e.xobject.join(' ')} >> >>`);
  pdf.set(pages, `<< /Type /Pages /Kids [${ref(page)}] /Count 1 >>`);
  pdf.set(catalog, `<< /Type /Catalog /Pages ${ref(pages)} >>`);
  const reader = new PdfReader(pdf.finish(catalog, pdf.add('<< >>')));
  const pageDict = reader.pages()[0]!;
  const n = (pageDict.dict.get('Contents') as PdfRef).n;
  return { pdf: reader, content: fromLatin1(await reader.streamOf(n)), resources: reader.dict(pageDict.dict.get('Resources')) };
}

describe('pdf graphics', () => {
  it('writes paths with flipped y, quadratic curves as cubics, and clips', async () => {
    const { content } = await onePage(async (c) => {
      pathOps(c, [['M', 0, 0], ['Q', 50, 0, 50, 50], ['Z']]);
      c.op('f');
      clipPath(c, SQUARE, true);
    });
    expect(content).toContain('0 200 m');
    // The cubic's end point is the quadratic's, flipped.
    expect(content).toMatch(/ 50 150 c h/);
    expect(content).toContain('W* n');
  });

  it('paints gradients as shadings, with a soft mask only for translucent stops', async () => {
    const { pdf, content, resources } = await onePage(async (c, g) => {
      c.op('q');
      clipPath(c, SQUARE);
      await g.paintGradient(
        c,
        {
          kind: 'axial',
          x0: 10,
          y0: 60,
          x1: 110,
          y1: 60,
          stops: [
            { pos: 0, color: [1, 0, 0], alpha: 1 },
            { pos: 0.5, color: [0, 1, 0], alpha: 1 },
            { pos: 1, color: [0, 0, 1], alpha: 1 },
          ],
        },
        { x: 10, y: 10, w: 100, h: 100 },
      );
      c.op('Q');
      await g.paintGradient(
        c,
        {
          kind: 'radial',
          cx: 60,
          cy: 60,
          r: 50,
          stops: [
            { pos: 0, color: [1, 1, 1], alpha: 0.2 },
            { pos: 1, color: [0, 0, 0], alpha: 1 },
          ],
        },
        { x: 10, y: 10, w: 100, h: 100 },
      );
    });
    const shadings = resources.get('Shading') as PdfDict;
    expect([...shadings.entries.keys()]).toEqual(['Sh1', 'Sh2', 'Sh3']);
    const axial = pdf.dict(shadings.get('Sh1'));
    expect(axial.get('ShadingType')).toBe(2);
    const fn = axial.get('Function') as PdfDict;
    expect(fn.get('FunctionType')).toBe(3);
    expect(fn.get('Bounds')).toEqual([0.5]);
    expect(pdf.dict(shadings.get('Sh2')).get('ShadingType')).toBe(3);
    // The translucent radial gradient has a grey shading behind a luminosity soft mask.
    const gray = pdf.dict(shadings.get('Sh3'));
    expect((gray.get('ColorSpace') as PdfName).name).toBe('DeviceGray');
    const states = resources.get('ExtGState') as PdfDict;
    const mask = (states.get('GS1') as PdfDict).get('SMask') as PdfDict;
    expect((mask.get('S') as PdfName).name).toBe('Luminosity');
    expect(content).toContain('/Sh1 sh');
    expect(content).toMatch(/\/GS1 gs\n\/Sh2 sh/);
  });

  it('draws a transparency group as a form at the given opacity', async () => {
    const { pdf, content, resources } = await onePage(async (c, g) => {
      await g.group(c, 0.5, async (inner) => {
        pathOps(inner, SQUARE);
        inner.op('f');
      });
      await g.group(c, 0.5, async () => {});
    });
    expect(content).toBe('q /GS1 gs /Fm1 Do Q\n');
    const form = (resources.get('XObject') as PdfDict).get('Fm1') as PdfRef;
    const dict = pdf.dict(form);
    expect(((dict.get('Group') as PdfDict).get('S') as PdfName).name).toBe('Transparency');
    expect(fromLatin1(await pdf.streamOf(form.n))).toContain('10 190 m');
    const alpha = (resources.get('ExtGState') as PdfDict).get('GS1') as PdfDict;
    expect(alpha.get('ca')).toBe(0.5);
  });
});
