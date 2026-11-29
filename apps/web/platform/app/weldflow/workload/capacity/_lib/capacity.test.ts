import { describe, expect, it } from 'vitest';
import type { MemberCapacity } from '@weldsuite/app-api-client/domains/flow-portfolio';
import { addDays, allSkills, bandOf, dayOfMonth, groupBySkill, monthSpans, mondayOf, percentOf, rangeOf, splitSkills } from './capacity';

const member = (memberId: string, skills: string[], hours: number[], weeklyHours = 40): MemberCapacity => ({
  memberId,
  weeklyHours,
  skills,
  hasProfile: true,
  cells: hours.map((h) => ({ hours: h, tentativeHours: 0, percent: (h / weeklyHours) * 100, band: 'ok' })),
  projects: [],
});

describe('capacity helpers', () => {
  it('bands a load like the API', () => {
    expect([bandOf(0, 0), bandOf(10, 25), bandOf(20, 50), bandOf(32, 80), bandOf(41, 101), bandOf(49, 121), bandOf(4, null)]).toEqual([
      'none',
      'under',
      'ok',
      'full',
      'over',
      'critical',
      'critical',
    ]);
  });

  it('computes ranges of whole weeks', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(rangeOf('2026-11-02', 2)).toEqual({ from: '2026-11-02', to: '2026-11-15' });
  });

  it('starts a range on the Monday of its week, so N weeks are N ISO week columns', () => {
    // 2026-11-29 is a Sunday: the week of Mon 23 Nov, not the one after.
    expect(mondayOf('2026-11-29')).toBe('2026-11-23');
    expect(mondayOf('2026-11-30')).toBe('2026-11-30');
    expect(mondayOf('2026-11-25')).toBe('2026-11-23');
    const range = rangeOf('2026-11-29', 14);
    expect(range).toEqual({ from: '2026-11-23', to: '2027-02-28' });
    const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 + 1;
    expect(days).toBe(14 * 7);
  });

  it('reads skills typed as text', () => {
    expect(splitSkills(' Backend, backend ,QA,, ')).toEqual(['Backend', 'QA']);
  });

  it('groups people by skill, with those without one last, and sums their weeks', () => {
    const people = [member('a', ['Backend', 'QA'], [20, 40]), member('b', ['backend'], [10, 10], 20), member('c', [], [5, 5])];
    const groups = groupBySkill(people, 2);
    expect(groups.map((g) => [g.key, g.members.length])).toEqual([
      ['backend', 2],
      ['qa', 1],
      ['', 1],
    ]);
    expect(groups[0].hours).toEqual([30, 50]);
    expect(groups[0].capacity).toEqual([60, 60]);
    expect(allSkills(people)).toEqual(['Backend', 'QA']);
    expect(percentOf(30, 60)).toBe(50);
    expect(percentOf(1, 0)).toBeNull();
  });

  it('groups week columns by the month they start in', () => {
    const weeks = ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-28', '2027-01-04'].map((startsOn) => ({ startsOn }));
    expect(monthSpans(weeks, 'en-US')).toEqual([
      { key: '2026-11', label: 'November 2026', span: 3 },
      { key: '2026-12', label: 'December 2026', span: 2 },
      { key: '2027-01', label: 'January 2027', span: 1 },
    ]);
    expect(monthSpans(weeks.slice(0, 1), 'nl-NL')[0]?.label).toBe('november 2026');
    expect(monthSpans([], 'en-US')).toEqual([]);
    expect(dayOfMonth('2026-11-30')).toBe(30);
  });
});
