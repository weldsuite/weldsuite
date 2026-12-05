import { openZip, parseXml, writeZip, type ZipFile } from '@weldsuite/zip-xml';
import { describe, expect, it } from 'vitest';
import { chartDataOf, chartFromData, chartOf, isChartValue } from '../../charts/value';
import { insertElements } from '../../editing/commands';
import { newPresentation } from '../../model/defaults';
import { Presentation } from '../../model/presentation';
import type { ElementNode } from '../../model/types';
import { applyOp } from '../../ops/apply';
import { isWellFormedSnapshot } from '../../serialize/snapshot-shape';
import { counterIds } from '../../test-support';
import { readPptx } from './read';
import { writePptx } from './write';

const SALES = [
  ['', 'Revenue', 'Costs'],
  ['Q1', 120, 80],
  ['Q2', 150, 95],
  ['Q3', 90, 110],
  ['Q4', 180, 100],
];

function deck(): { p: Presentation; slide: string; ids: string[] } {
  const makeId = counterIds('x_');
  const p = newPresentation({}, makeId);
  const slide = p.slides()[0]!.id;
  const { op, ids } = insertElements(
    p,
    slide,
    [
      { type: 'chart', x: 40, y: 40, w: 400, h: 240, name: 'Sales', chart: chartFromData('column', SALES, { title: 'Sales', xTitle: 'Quarter', yTitle: 'EUR', legend: 'right', colors: [undefined, '#123456'] }) },
      { type: 'chart', x: 460, y: 40, w: 240, h: 240, chart: chartFromData('pie', SALES.map((r) => r.slice(0, 2)), { legend: 'bottom' }) },
      {
        type: 'chart',
        x: 40,
        y: 300,
        w: 300,
        h: 200,
        chart: chartFromData('scatter', [
          ['x', 'Height'],
          [1, 2.5],
          [2, 4],
          [3.5, 5.25],
        ]),
      },
      { type: 'chart', x: 360, y: 300, w: 300, h: 200, chart: chartFromData('area', SALES, { stacking: 'stacked', legend: 'top' }) },
    ],
    {},
    makeId,
  );
  applyOp(p, op);
  return { p, slide, ids };
}

async function write(p: Presentation): Promise<Uint8Array> {
  return writePptx(p, { title: 'Charts', date: new Date(Date.UTC(2026, 11, 4)) });
}

function charts(snapshot: Parameters<typeof Presentation.fromSnapshot>[0]): ElementNode[] {
  const q = Presentation.fromSnapshot(snapshot);
  return q.elements(q.slides()[0]!.id).filter((e) => e.type === 'chart');
}

/** The package with some parts replaced (a string) or removed (null). */
async function repack(bytes: Uint8Array, change: Record<string, string | null>): Promise<Uint8Array> {
  const zip = openZip(bytes);
  const files: ZipFile[] = [];
  for (const name of zip.names()) {
    if (name in change) {
      const next = change[name];
      if (next !== null && next !== undefined) files.push({ name, data: next });
      continue;
    }
    files.push({ name, data: (await zip.read(name))! });
  }
  return writeZip(files, { date: new Date(0) });
}

describe('pptx charts', () => {
  it('writes charts as PowerPoint does: a chart part with an embedded workbook', async () => {
    const zip = openZip(await write(deck().p));
    const names = zip.names();
    for (let n = 1; n <= 4; n++) {
      expect(names).toContain(`ppt/charts/chart${n}.xml`);
      expect(names).toContain(`ppt/charts/_rels/chart${n}.xml.rels`);
      expect(names).toContain(`ppt/embeddings/Microsoft_Excel_Worksheet${n}.xlsx`);
    }
    const types = parseXml((await zip.readText('[Content_Types].xml'))!);
    const override = (part: string) => types.children.find((c) => c.name === 'Override' && c.attrs.PartName === part)?.attrs.ContentType;
    expect(override('/ppt/charts/chart1.xml')).toBe('application/vnd.openxmlformats-officedocument.drawingml.chart+xml');
    expect(override('/ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

    const slide = (await zip.readText('ppt/slides/slide1.xml'))!;
    expect(slide.match(/<p:graphicFrame>/g)).toHaveLength(4);
    expect(slide).toContain('uri="http://schemas.openxmlformats.org/drawingml/2006/chart"');
    const slideRels = parseXml((await zip.readText('ppt/slides/_rels/slide1.xml.rels'))!);
    expect(slideRels.children.filter((r) => r.attrs.Type?.endsWith('/chart')).map((r) => r.attrs.Target)).toEqual(['../charts/chart1.xml', '../charts/chart2.xml', '../charts/chart3.xml', '../charts/chart4.xml']);

    const chart1 = (await zip.readText('ppt/charts/chart1.xml'))!;
    const root = parseXml(chart1);
    expect(root.name).toBe('chartSpace');
    expect(chart1).toContain('<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"');
    // Cached values, so a viewer without the workbook still draws the chart.
    expect(chart1).toContain('<c:barDir val="col"/>');
    expect(chart1).toContain('<c:v>Revenue</c:v>');
    expect(chart1).toContain('<c:v>180</c:v>');
    expect(chart1).toContain('<c:f>Sheet1!$B$2:$B$5</c:f>');
    expect(chart1).toContain('<a:srgbClr val="123456"/>');
    expect(chart1).toContain('<c:externalData r:id="rId1">');
    const rels = parseXml((await zip.readText('ppt/charts/_rels/chart1.xml.rels'))!);
    expect(rels.children[0]!.attrs).toMatchObject({ Id: 'rId1', Target: '../embeddings/Microsoft_Excel_Worksheet1.xlsx' });
    expect((await zip.readText('ppt/charts/chart2.xml'))!).toContain('<c:pieChart>');
    expect((await zip.readText('ppt/charts/chart3.xml'))!).toContain('<c:scatterChart>');
    expect((await zip.readText('ppt/charts/chart4.xml'))!).toContain('<c:grouping val="stacked"/>');
  });

  it('reads them back with their data, type, titles and colours', async () => {
    const { p, ids } = deck();
    const read = await readPptx(await write(p), { makeId: counterIds('y_') });
    expect(read.warnings).not.toContain('charts');
    expect(isWellFormedSnapshot(read.snapshot)).toBe(true);
    const els = charts(read.snapshot);
    expect(els).toHaveLength(4);
    els.forEach((el, i) => {
      const orig = p.node(ids[i]!) as ElementNode;
      expect({ x: el.x, y: el.y, w: el.w, h: el.h }).toEqual({ x: orig.x, y: orig.y, w: orig.w, h: orig.h });
      expect(isChartValue(el.chart)).toBe(true);
      // The same chart over the same data.
      const before = chartOf(orig.chart)!.chart;
      const after = chartOf(el.chart)!.chart;
      expect(after.type).toBe(before.type);
      expect(after.title).toBe(before.title);
      expect(after.legend ?? 'bottom').toBe(before.legend ?? 'bottom');
      expect(after.stacking).toBe(before.stacking);
      expect(after.xTitle).toBe(before.xTitle);
      expect(after.yTitle).toBe(before.yTitle);
      expect(after.series.map((s) => s.color)).toEqual(before.series.map((s) => s.color));
      const a = chartDataOf(orig.chart)!;
      const b = chartDataOf(el.chart)!;
      expect(b.categories).toEqual(a.categories);
      expect(b.series.map((s) => [s.name, s.values, s.x])).toEqual(a.series.map((s) => [s.name, s.values, s.x]));
    });
    expect(els[0]!.name).toBe('Sales');

    // And once more: what was read writes and reads the same.
    const again = await readPptx(await write(Presentation.fromSnapshot(read.snapshot)), { makeId: counterIds('z_') });
    const second = charts(again.snapshot);
    expect(second.map((e) => chartDataOf(e.chart))).toEqual(els.map((e) => chartDataOf(e.chart)));
  });

  it('falls back to the cached values when the workbook is missing', async () => {
    const bytes = await repack(await write(deck().p), { 'ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx': null, 'ppt/embeddings/Microsoft_Excel_Worksheet3.xlsx': null });
    const read = await readPptx(bytes, { makeId: counterIds('y_') });
    expect(read.warnings).not.toContain('charts');
    const els = charts(read.snapshot);
    expect(els).toHaveLength(4);
    const column = chartDataOf(els[0]!.chart)!;
    expect(column.categories).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
    expect(column.series.map((s) => s.name)).toEqual(['Revenue', 'Costs']);
    expect(column.series[1]!.values).toEqual([80, 95, 110, 100]);
    expect(chartOf(els[0]!.chart)!.chart).toMatchObject({ type: 'column', title: 'Sales', legend: 'right', xTitle: 'Quarter', yTitle: 'EUR' });
    expect(chartOf(els[0]!.chart)!.chart.series[1]!.color).toBe('#123456');
    const scatter = chartDataOf(els[2]!.chart)!;
    expect(scatter.series[0]!.x).toEqual([1, 2, 3.5]);
    expect(scatter.series[0]!.values).toEqual([2.5, 4, 5.25]);
  });

  it('warns about a chart kind it cannot draw and leaves it out', async () => {
    const bytes = await write(deck().p);
    const radar = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<c:chart><c:plotArea><c:layout/><c:radarChart><c:radarStyle val="marker"/><c:ser><c:idx val="0"/><c:order val="0"/><c:val><c:numRef><c:f>Sheet1!$B$2:$B$3</c:f><c:numCache><c:ptCount val="2"/><c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="1"><c:v>2</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:radarChart></c:plotArea></c:chart>
</c:chartSpace>`;
    const read = await readPptx(await repack(bytes, { 'ppt/charts/chart2.xml': radar }), { makeId: counterIds('y_') });
    expect(read.warnings).toContain('charts');
    expect(isWellFormedSnapshot(read.snapshot)).toBe(true);
    expect(charts(read.snapshot).map((e) => chartOf(e.chart)!.chart.type)).toEqual(['column', 'scatter', 'area']);
  });

  it('reads a chart whose workbook does not match its references from the cache', async () => {
    const bytes = await write(deck().p);
    const zip = openZip(bytes);
    // The column chart's workbook swapped for the pie chart's: Sheet1!C2:C5 is empty there.
    const other = (await zip.read('ppt/embeddings/Microsoft_Excel_Worksheet2.xlsx'))!;
    const files: ZipFile[] = [];
    for (const name of zip.names()) files.push({ name, data: name === 'ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx' ? other : (await zip.read(name))! });
    const read = await readPptx(await writeZip(files, { date: new Date(0) }), { makeId: counterIds('y_') });
    const column = chartDataOf(charts(read.snapshot)[0]!.chart)!;
    expect(column.series[1]!.values).toEqual([80, 95, 110, 100]);
  });
});
