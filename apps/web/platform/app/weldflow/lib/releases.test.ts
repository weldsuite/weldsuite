import { describe, expect, it } from 'vitest';
import type { ReleaseItem } from '@weldsuite/app-api-client/schemas/flow-agile';
import { makeRelease } from '@/app/weldflow/project/[projectId]/tasks/backlog/_components/backlog-test-fixtures';
import { dayToDate, draftReleaseNotes, isOverdue, releasePercent, sortReleases, unfinishedItems } from './releases';

const item = (over: Partial<ReleaseItem> & { id: string }): ReleaseItem => ({
  number: null,
  title: `Item ${over.id}`,
  type: 'story',
  status: 'done',
  storyPoints: null,
  pullRequests: [],
  ...over,
});

describe('releasePercent', () => {
  it('counts points, or items when nothing is estimated', () => {
    expect(releasePercent({ items: 4, done: 1, points: 10, pointsDone: 7 })).toBe(70);
    expect(releasePercent({ items: 4, done: 1, points: 0, pointsDone: 0 })).toBe(25);
    expect(releasePercent({ items: 0, done: 0, points: 0, pointsDone: 0 })).toBe(0);
  });
});

describe('target dates', () => {
  it('reads a day as that day here', () => {
    const date = dayToDate('2026-12-24');
    expect([date?.getFullYear(), date?.getMonth(), date?.getDate()]).toEqual([2026, 11, 24]);
    expect(dayToDate(null)).toBeUndefined();
    expect(dayToDate('soon')).toBeUndefined();
  });

  it('is overdue from the day after the target, while it is planned', () => {
    const release = makeRelease({ id: 'r1', targetDate: '2026-12-24' });
    expect(isOverdue(release, new Date(2026, 11, 24, 23))).toBe(false);
    expect(isOverdue(release, new Date(2026, 11, 25))).toBe(true);
    expect(isOverdue({ ...release, status: 'released' }, new Date(2026, 11, 25))).toBe(false);
    expect(isOverdue({ ...release, targetDate: null }, new Date(2026, 11, 25))).toBe(false);
  });
});

describe('sortReleases', () => {
  it('puts the planned ones first by target date, then the released ones, the latest first', () => {
    const order = sortReleases([
      makeRelease({ id: 'old', status: 'released', releasedAt: '2026-10-01T00:00:00Z' }),
      makeRelease({ id: 'undated', name: '10' }),
      makeRelease({ id: 'undated2', name: '9' }),
      makeRelease({ id: 'late', targetDate: '2027-02-01' }),
      makeRelease({ id: 'soon', targetDate: '2027-01-01' }),
      makeRelease({ id: 'new', status: 'released', releasedAt: '2026-11-01T00:00:00Z' }),
    ]).map((release) => release.id);
    expect(order).toEqual(['soon', 'late', 'undated2', 'undated', 'new', 'old']);
  });
});

describe('release notes', () => {
  const headings = { new: 'New', fixed: 'Fixed', other: 'Other changes' };

  it('drafts them from the finished items, by kind', () => {
    const items = [
      item({ id: 'a', number: 12, title: 'Export *all* rows' }),
      item({ id: 'b', number: 13, title: 'Crash on save', type: 'bug' }),
      item({ id: 'c', title: 'Upgrade library', type: 'task' }),
      item({ id: 'd', title: 'Not finished', status: 'todo' }),
      item({ id: 'e', title: 'Dropped', status: 'cancelled' }),
    ];
    expect(draftReleaseNotes(items, headings)).toBe(
      ['## New', '', String.raw`- Export \*all\* rows (#12)`, '', '## Fixed', '', '- Crash on save (#13)', '', '## Other changes', '', '- Upgrade library'].join('\n'),
    );
    expect(unfinishedItems(items).map((left) => left.id)).toEqual(['d']);
  });

  it('is empty without finished items', () => {
    expect(draftReleaseNotes([item({ id: 'a', status: 'todo' })], headings)).toBe('');
  });
});
