import { describe, expect, it } from 'vitest';
import { moveDealBetweenStages } from './move-deal';

const board = () => [
  {
    id: 'new',
    deals: [
      { id: 'd1', stage: 'new', value: 10 },
      { id: 'd2', stage: 'new', value: 20 },
    ],
    count: 2,
    value: 30,
  },
  { id: 'won', deals: [{ id: 'd3', stage: 'won', value: 5 }], count: 1, value: 5 },
];

describe('moveDealBetweenStages', () => {
  it('moves the deal with its count and value, and leaves the old board as it was', () => {
    const before = board();
    const after = moveDealBetweenStages(before, 'd1', 'new', 'won');
    expect(after.map((s) => [s.id, s.deals.map((d) => d.id), s.count, s.value])).toEqual([
      ['new', ['d2'], 1, 20],
      ['won', ['d3', 'd1'], 2, 15],
    ]);
    expect(after[1]!.deals[1]!.stage).toBe('won');
    expect(before).toEqual(board());
  });

  it('moving it back gives the board it started from', () => {
    const moved = moveDealBetweenStages(board(), 'd1', 'new', 'won');
    expect(moveDealBetweenStages(moved, 'd1', 'won', 'new', 0)).toEqual(board());
  });

  it('does nothing for a deal that is not there', () => {
    const before = board();
    expect(moveDealBetweenStages(before, 'gone', 'new', 'won')).toBe(before);
  });
});
