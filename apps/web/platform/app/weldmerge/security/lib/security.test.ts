import { describe, expect, it } from 'vitest';
import type { MergeFinding } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import {
  findingFiltersToQuery,
  findingFiltersToSearch,
  findingSubject,
  findingsHref,
  formatLocation,
  groupFindings,
  hasActiveFilters,
  highestSeverity,
  parseFindingFilters,
  percent,
  retryMinutes,
  safeHref,
  slaState,
} from './security';

const search = (query: string) => new URLSearchParams(query);

describe('finding filters in the URL', () => {
  it('reads known values and ignores unknown ones', () => {
    expect(parseFindingFilters(search('kind=secret&severity=high&status=dismissed&q=%20lodash%20&knownExploited=true&repositoryId=mrp_1'))).toEqual({
      repositoryId: 'mrp_1',
      kind: 'secret',
      severity: 'high',
      status: 'dismissed',
      q: 'lodash',
      knownExploited: true,
      group: undefined,
    });
    const bad = parseFindingFilters(search('kind=nope&severity=huge&status=weird&knownExploited=1'));
    expect(bad.kind).toBeUndefined();
    expect(bad.severity).toBeUndefined();
    expect(bad.status).toBeUndefined();
    expect(bad.knownExploited).toBeUndefined();
  });

  it('round-trips and keeps the default status out of the URL', () => {
    expect(findingFiltersToSearch({ status: 'open' })).toBe('');
    const filters = { kind: 'dependency', severity: 'critical', status: 'all', q: 'a b', knownExploited: true } as const;
    expect(parseFindingFilters(search(findingFiltersToSearch(filters)))).toMatchObject(filters);
    expect(findingsHref({})).toBe('/weldmerge/security/findings');
    expect(findingsHref({ severity: 'high' })).toBe('/weldmerge/security/findings?severity=high');
  });

  it('asks for open findings unless told otherwise', () => {
    expect(findingFiltersToQuery({}).status).toEqual(['open']);
    expect(findingFiltersToQuery({ status: 'all' }).status).toBeUndefined();
    expect(findingFiltersToQuery({ kind: 'code', severity: 'low' })).toMatchObject({ kind: ['code'], severity: ['low'] });
  });

  it('counts anything but the default view as an active filter', () => {
    expect(hasActiveFilters({})).toBe(false);
    expect(hasActiveFilters({ status: 'open' })).toBe(false);
    expect(hasActiveFilters({ status: 'fixed' })).toBe(true);
    expect(hasActiveFilters({ q: 'x' })).toBe(true);
  });
});

describe('slaState', () => {
  const now = Date.parse('2026-12-05T12:00:00Z');
  it('is overdue only for an open finding past its deadline', () => {
    expect(slaState({ status: 'open', slaDueAt: '2026-12-01T00:00:00Z' }, now)).toBe('overdue');
    expect(slaState({ status: 'open', slaDueAt: '2026-12-10T00:00:00Z' }, now)).toBe('due');
    expect(slaState({ status: 'open', slaDueAt: null }, now)).toBe('none');
    expect(slaState({ status: 'fixed', slaDueAt: '2026-12-01T00:00:00Z' }, now)).toBe('none');
    expect(slaState({ status: 'dismissed', slaDueAt: '2026-12-01T00:00:00Z' }, now)).toBe('none');
  });
});

describe('subjects and locations', () => {
  it('formats a line range', () => {
    expect(formatLocation('src/a.ts', 10, 12)).toBe('src/a.ts:10-12');
    expect(formatLocation('src/a.ts', 10, 10)).toBe('src/a.ts:10');
    expect(formatLocation('src/a.ts', null, null)).toBe('src/a.ts');
    expect(formatLocation(null, 1, 2)).toBeNull();
  });

  it('names the package before the file', () => {
    expect(findingSubject({ packageName: 'lodash', installedVersion: '4.17.20', filePath: 'package-lock.json' })).toBe('lodash@4.17.20');
    expect(findingSubject({ packageName: null, filePath: 'x.ts', startLine: 3, endLine: null })).toBe('x.ts:3');
  });

  it('picks the highest severity', () => {
    expect(highestSeverity(['low', 'high', 'medium'])).toBe('high');
    expect(highestSeverity([])).toBe('unknown');
  });
});

describe('groupFindings', () => {
  const base = { kind: 'secret', ruleId: 'aws-key', filePath: 'a.env' } as MergeFinding;
  const make = (id: string, over: Partial<MergeFinding>): MergeFinding => ({ ...base, id, ...over }) as MergeFinding;

  it('groups secrets by rule and file and leaves other kinds alone', () => {
    const groups = groupFindings([
      make('1', {}),
      make('2', { kind: 'dependency', ruleId: 'GHSA-1' }),
      make('3', {}),
      make('4', { filePath: 'b.env' }),
    ]);
    expect(groups.map((g) => g.findings.map((f) => f.id))).toEqual([['1', '3'], ['2'], ['4']]);
  });
});

describe('safeHref', () => {
  it('only lets http and https through', () => {
    expect(safeHref('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,<b>')).toBeNull();
    expect(safeHref('not a url')).toBeNull();
    expect(safeHref(null)).toBeNull();
  });
});

describe('small formatters', () => {
  it('formats percentages', () => {
    expect(percent(0.1234)).toBe('12');
    expect(percent(0.0123)).toBe('1.2');
  });

  it('rounds the retry wait up to whole minutes', () => {
    expect(retryMinutes({ retryAfterSeconds: 61 })).toBe(2);
    expect(retryMinutes({ retryAfterSeconds: 1 })).toBe(1);
    expect(retryMinutes(undefined)).toBe(5);
  });
});
