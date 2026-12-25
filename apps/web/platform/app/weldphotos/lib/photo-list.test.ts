import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Photo } from '@weldsuite/app-api-client/schemas/photos';
import { durationLabel, groupByMonth } from './photo-dates';
import { readPhotoSearch } from './photo-search';
import { usePhotoSelection } from './use-photo-selection';

const photo = (id: string, takenAt = '2026-12-24T20:15:00.000Z') => ({ id, takenAt }) as Photo;
const ids = (photos: readonly Photo[]) => photos.map(({ id }) => id);

describe('groupByMonth', () => {
  it('goes by the wall clock, whatever zone this device is in', () => {
    const groups = groupByMonth([photo('a', '2027-01-01T00:30:00.000Z'), photo('b', '2026-12-31T23:30:00.000Z'), photo('c', '2026-12-01T00:00:00.000Z')]);
    expect(groups.map((group) => [group.month, ids(group.photos)])).toEqual([
      ['2027-01', ['a']],
      ['2026-12', ['b', 'c']],
    ]);
  });
});

describe('durationLabel', () => {
  it('shows hours only when there are any', () => {
    expect(durationLabel(6000)).toBe('0:06');
    expect(durationLabel(65_400)).toBe('1:05');
    expect(durationLabel(3_729_000)).toBe('1:02:09');
  });
});

describe('readPhotoSearch', () => {
  it('drops what it does not know', () => {
    expect(readPhotoSearch({ month: '2026-12', kind: 'video', q: 2026, photo: 'f_1' })).toEqual({ month: '2026-12', kind: 'video', q: '2026', photo: 'f_1' });
    expect(readPhotoSearch({ month: 'soon', kind: 'song', q: '' })).toEqual({});
  });
});

describe('usePhotoSelection', () => {
  const photos = ['a', 'b', 'c', 'd'].map((id) => photo(id));

  it('chooses one, a range, and lets go', () => {
    const { result } = renderHook(() => usePhotoSelection(photos));
    act(() => result.current.toggle('d'));
    act(() => result.current.toggle('b', true));
    expect(ids(result.current.photos)).toEqual(['b', 'c', 'd']);
    act(() => result.current.toggle('c'));
    expect(ids(result.current.photos)).toEqual(['b', 'd']);
    act(() => result.current.clear());
    expect(result.current.photos).toEqual([]);
  });

  it('lets go of a photo that left the list', () => {
    const { result, rerender } = renderHook(({ list }) => usePhotoSelection(list), { initialProps: { list: photos } });
    act(() => result.current.toggle('a'));
    rerender({ list: photos.slice(1) });
    expect(result.current.photos).toEqual([]);
  });
});
