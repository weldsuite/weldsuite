import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const server = vi.hoisted(() => ({
  entries: [] as { id: string; stageId: string; enteredAt: string | null }[],
  asked: [] as string[][],
}));

vi.mock('@/hooks/queries/use-opportunities-queries', () => ({
  useDealStageEntries: (stageIds: string[]) => {
    server.asked.push(stageIds);
    return { data: server.entries };
  },
}));

import { useTimeInStage } from './use-time-in-stage';

const board = (first: string[], second: string[]) => [
  { id: 's1', deals: first.map((id) => ({ id })) },
  { id: 's2', deals: second.map((id) => ({ id })) },
];

describe('useTimeInStage', () => {
  it('answers for the deals of tracked stages only', () => {
    server.entries = [
      { id: 'a', stageId: 's1', enteredAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b', stageId: 's2', enteredAt: '2026-01-02T00:00:00.000Z' },
    ];
    const tracked = new Set(['s1']);
    const stages = board(['a'], ['b']);
    const { result } = renderHook(() => useTimeInStage(stages, tracked));
    expect([...result.current]).toEqual([['a', '2026-01-01T00:00:00.000Z']]);
    expect(server.asked.at(-1)).toEqual(['s1']);
  });

  it('counts a move made on the board from now, and forgets it when the deal goes back', () => {
    vi.useFakeTimers({ now: new Date('2026-03-01T12:00:00.000Z') });
    server.entries = [{ id: 'a', stageId: 's1', enteredAt: '2026-01-01T00:00:00.000Z' }];
    const tracked = new Set(['s1', 's2']);
    const { result, rerender } = renderHook(({ stages }) => useTimeInStage(stages, tracked), {
      initialProps: { stages: board(['a'], []) },
    });

    rerender({ stages: board([], ['a']) });
    expect(result.current.get('a')).toBe('2026-03-01T12:00:00.000Z');

    rerender({ stages: board(['a'], []) });
    expect(result.current.get('a')).toBe('2026-01-01T00:00:00.000Z');
    vi.useRealTimers();
  });

  it('says nothing rather than showing the time on another stage', () => {
    server.entries = [{ id: 'a', stageId: 's2', enteredAt: '2026-01-01T00:00:00.000Z' }];
    const tracked = new Set(['s1']);
    const stages = board(['a'], []);
    const { result } = renderHook(() => useTimeInStage(stages, tracked));
    expect(result.current.size).toBe(0);
  });
});
