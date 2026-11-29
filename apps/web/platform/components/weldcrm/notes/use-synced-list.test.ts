import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { mergeIncoming, useSyncedList } from './use-synced-list';

const note = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra });

describe('useSyncedList', () => {
  it('follows the incoming list when it arrives after the first render', () => {
    const { result, rerender } = renderHook(({ list }) => useSyncedList(list), {
      initialProps: { list: [] as { id: string }[] },
    });
    expect(result.current[0]).toEqual([]);
    rerender({ list: [note('a'), note('b'), note('c')] });
    expect(result.current[0].map((n) => n.id)).toEqual(['a', 'b', 'c']);
  });

  it('picks up a note that appears in a later refetch', () => {
    const { result, rerender } = renderHook(({ list }) => useSyncedList(list), {
      initialProps: { list: [note('a'), note('b')] },
    });
    rerender({ list: [note('a'), note('b'), note('c')] });
    expect(result.current[0]).toHaveLength(3);
  });

  it('keeps optimistic local edits until the next refresh', () => {
    const list = [note('a', { pinned: false })];
    const { result } = renderHook(() => useSyncedList(list));
    act(() => result.current[1]((prev) => prev.map((n) => ({ ...n, pinned: true }))));
    expect(result.current[0][0]).toMatchObject({ pinned: true });
  });

  it('keeps a locally created item the refetch does not list yet', () => {
    const merged = mergeIncoming([note('new'), note('a')], [note('a')], (n) => n.id === 'new');
    expect(merged.map((n) => n.id)).toEqual(['new', 'a']);
    expect(mergeIncoming([note('gone')], [note('a')], () => false).map((n) => n.id)).toEqual(['a']);
  });
});
