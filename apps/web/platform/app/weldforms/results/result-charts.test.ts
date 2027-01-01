import { describe, expect, it } from 'vitest';
import type { FormInsights, FormResultsSummary } from '@weldsuite/app-api-client/schemas/weldforms';
import { DEFAULT_LAYOUT, hideChart, layoutToStore, parseResultsLayout, placeResults, resultCharts, sameResults, showChart } from './result-charts';

const field = (blockId: string, kind: 'text' | 'boolean') =>
  kind === 'text'
    ? { blockId, type: 'long_text', title: blockId, answered: 2, kind, latest: [] }
    : { blockId, type: 'yes_no', title: blockId, answered: 2, kind, yes: 1, no: 1 };

const summary = (total: number) =>
  ({ totalResponses: total, averageScore: null, fields: [field('b1', 'text'), field('b2', 'boolean')] }) as unknown as FormResultsSummary;
const insights = (starts: number) =>
  ({ views: 9, starts, completions: 1, byDay: [], bySource: [], dropOff: [{ blockId: 'b1' }] }) as unknown as FormInsights;

const charts = resultCharts(summary(2), insights(3), true);
const ids = (boxes: Array<{ id: string }>) => boxes.map(({ id }) => id);

describe('resultCharts', () => {
  it('has the activity, the summary, every question and the drop-off, in that order', () => {
    expect(ids(charts)).toEqual(['activity', 'ai', 'question:b1', 'question:b2', 'dropOff', 'sources']);
  });

  it('makes no summary of answers without themes, such as email addresses', () => {
    const emails = { ...summary(2), fields: [{ ...field('b1', 'text'), type: 'email' }] } as unknown as FormResultsSummary;
    expect(ids(resultCharts(emails, insights(3), true))).not.toContain('ai');
  });

  it('leaves out what has nothing to draw', () => {
    expect(ids(resultCharts(summary(0), insights(0), true))).toEqual(['activity']);
    expect(ids(resultCharts(summary(2), insights(3), false))).not.toContain('ai');
    expect(resultCharts(undefined, undefined, true)).toEqual([]);
  });
});

describe('a layout', () => {
  it('puts every chart in full rows until someone moves one', () => {
    const boxes = placeResults(charts, DEFAULT_LAYOUT);
    expect(boxes.map(({ id, x, w }) => [id, x, w])).toEqual([
      ['activity', 0, 12],
      ['ai', 0, 12],
      ['question:b1', 0, 6],
      ['question:b2', 6, 6],
      ['dropOff', 0, 6],
      ['sources', 6, 6],
    ]);
  });

  it('gives a chart that would leave half its row empty all of it', () => {
    const odd = charts.filter(({ id }) => id !== 'question:b2');
    expect(placeResults(odd, DEFAULT_LAYOUT).map(({ id, w }) => [id, w])).toEqual([
      ['activity', 12],
      ['ai', 12],
      ['question:b1', 6],
      ['dropOff', 6],
      ['sources', 12],
    ]);
    // Not one that someone made this small.
    expect(placeResults(odd, { charts: odd.map(({ id, w }) => ({ id, w, h: 6 })), hidden: [] }).at(-1)).toMatchObject({ id: 'sources', w: 6 });
  });

  it('adds a question that is new since the layout was saved at the end', () => {
    const saved = { charts: [{ id: 'question:b2', w: 12, h: 8 }, { id: 'activity', w: 12, h: 6 }], hidden: ['ai', 'sources', 'dropOff'] };
    expect(ids(placeResults(charts, saved))).toEqual(['question:b2', 'activity', 'question:b1']);
  });

  it('takes a chart away and puts it back as the last one', () => {
    const without = hideChart(placeResults(charts, DEFAULT_LAYOUT), [], 'question:b1');
    expect(ids(placeResults(charts, without))).not.toContain('question:b1');
    const again = showChart(placeResults(charts, without), without.hidden, charts.find(({ id }) => id === 'question:b1')!);
    expect(again.hidden).toEqual([]);
    expect(ids(placeResults(charts, again)).at(-1)).toBe('question:b1');
  });

  it('keeps the place of a chart that has nothing to draw right now', () => {
    const saved = { charts: [{ id: 'question:b2', w: 12, h: 8 }], hidden: [] };
    const quiet = resultCharts(summary(0), insights(0), true);
    const stored = layoutToStore(placeResults(quiet, saved), [], saved, quiet);
    expect(stored.charts).toContainEqual({ id: 'question:b2', w: 12, h: 8 });
  });

  it('knows when nothing changed', () => {
    const boxes = placeResults(charts, DEFAULT_LAYOUT);
    expect(sameResults({ boxes, hidden: ['a', 'b'] }, { boxes, hidden: ['b', 'a'] })).toBe(true);
    expect(sameResults({ boxes, hidden: [] }, { boxes, hidden: ['a'] })).toBe(false);
  });

  it('survives whatever was stored', () => {
    expect(parseResultsLayout(undefined)).toEqual(DEFAULT_LAYOUT);
    expect(parseResultsLayout({ charts: 'x', hidden: [1, 'ai'] })).toEqual({ charts: [], hidden: ['ai'] });
    expect(parseResultsLayout({ charts: [null, { id: 'a', w: 7, h: 99 }, { id: 'b' }] }).charts).toEqual([{ id: 'a', w: expect.any(Number), h: 8 }]);
  });
});
