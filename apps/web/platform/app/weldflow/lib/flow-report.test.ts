import { describe, expect, it } from 'vitest';
import type { FlowReport } from '@weldsuite/app-api-client/schemas/flow-agile';
import { dayNumber, dayOf, dayPosition, flowBands, flowPeriod, itemsInProgress } from './flow-report';

const NOW = Date.parse('2026-12-28T23:30:00Z');

const report: FlowReport = {
  from: '2026-12-27',
  to: '2026-12-28',
  cycleTime: { summary: { count: 0, average: null, p50: null, p85: null }, withoutStart: 0, items: [] },
  cumulativeFlow: {
    stages: [
      { id: 's1', name: 'To do', color: '#111111', status: 'todo' },
      { id: 's2', name: 'Doing', color: null, status: 'in_progress' },
      { id: 's3', name: 'Review', color: '#333333', status: 'in_review' },
      { id: 's4', name: 'Done', color: '#444444', status: 'done' },
    ],
    days: [
      { date: '2026-12-27', counts: [5, 0, 0, 0] },
      { date: '2026-12-28', counts: [1, 2, 1, 1] },
    ],
  },
};

describe('flowPeriod', () => {
  it('counts a preset back from today, today included', () => {
    expect(flowPeriod('last_7_days', NOW)).toEqual({ range: 'last_7_days', from: '2026-12-22', to: '2026-12-28', tooLong: false });
  });

  it('is the last 30 days for a range this report does not offer', () => {
    expect(flowPeriod('this_quarter', NOW)).toMatchObject({ range: 'last_30_days', from: '2026-11-29' });
  });

  it('takes a custom range up to 366 days', () => {
    expect(flowPeriod('2026-01-01..2026-02-01', NOW)).toEqual({
      range: '2026-01-01..2026-02-01',
      from: '2026-01-01',
      to: '2026-02-01',
      tooLong: false,
    });
    expect(flowPeriod('2024-01-01..2024-12-31', NOW).tooLong).toBe(false);
    expect(flowPeriod('2024-01-01..2025-01-01', NOW).tooLong).toBe(true);
  });
});

describe('days', () => {
  it('turns a day into its number and back', () => {
    expect(dayNumber('1970-01-02')).toBe(1);
    expect(dayOf(dayNumber('2026-12-28'))).toBe('2026-12-28');
    expect(dayPosition('1970-01-03T12:00:00.000Z')).toBe(2.5);
  });
});

describe('the figures', () => {
  it('counts the items in stages of ongoing work on the last day', () => {
    expect(itemsInProgress(report)).toBe(3);
  });

  it('stacks the board from its last stage up', () => {
    const bands = flowBands(report);
    expect(bands.map((band) => band.label)).toEqual(['Done', 'Review', 'Doing', 'To do']);
    expect(bands[3]).toMatchObject({ values: [5, 1], color: '#111111' });
    expect(bands[2]?.color).toBeUndefined();
  });
});
