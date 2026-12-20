import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import type { OutsideEuService } from '@weldsuite/app-api-client/schemas/outside-eu-services';
import {
  categoryOf,
  countryName,
  fill,
  groupByCategory,
  labelOfUse,
  matchesServiceFilter,
  matchesServiceSearch,
  serviceData,
  switchedOnText,
} from './outside-eu-view';

const strings = en.settings.outsideEu;

const service = (over: Partial<OutsideEuService> = {}): OutsideEuService => ({
  id: 'slack',
  name: 'Slack',
  company: 'Slack Technologies',
  country: 'US',
  data: 'Messages',
  account: 'workspace',
  uses: [{ module: 'desk', key: 'no-such-use', label: 'Helpdesk replies' }],
  enabled: false,
  ...over,
});

const day = (iso: string) => iso.slice(0, 10);

describe('outside-eu view', () => {
  it('fills placeholders and keeps unknown ones', () => {
    expect(fill('{a} and {b}', { a: 'one' })).toBe('one and {b}');
  });

  it('falls back to the backend text for what this build does not name', () => {
    expect(countryName(strings, 'ZZ')).toBe('ZZ');
    expect(serviceData(strings, service({ id: 'new-service', data: 'Backend text' }))).toBe('Backend text');
    expect(labelOfUse(strings, { module: 'x', key: 'no-such-use', label: 'Backend label' })).toBe('Backend label');
  });

  it('says who switched a service on, and nothing while it is off', () => {
    const on = { enabled: true, enabledAt: '2026-12-01T10:00:00Z' };
    expect(switchedOnText(strings, service(), day)).toBeNull();
    expect(switchedOnText(strings, service({ ...on, via: 'move' }), day)).toBe(fill(strings.enabledByMove, { date: '2026-12-01' }));
    expect(switchedOnText(strings, service({ ...on, via: 'staff' }), day)).toBe(fill(strings.enabledByStaff, { date: '2026-12-01' }));
    expect(switchedOnText(strings, service({ ...on, via: 'admin', enabledByName: 'Ann' }), day)).toBe(
      fill(strings.enabledBy, { user: 'Ann', date: '2026-12-01' }),
    );
    expect(switchedOnText(strings, service({ ...on, enabledBy: 'usr_1' }), day)).toContain('usr_1');
    expect(switchedOnText(strings, service(on), day)).toBeNull();
  });

  it('groups services by category in page order, leaving out empty groups', () => {
    const groups = groupByCategory([service({ id: 'shopify' }), service({ id: 'newcomer' }), service({ id: 'slack' })]);
    expect(groups.map((g) => g.category)).toEqual(['communication', 'ecommerce', 'other']);
    expect(categoryOf({ id: 'github' })).toBe('developerTools');
  });

  it('filters by status, account and category, "is" or "is not"', () => {
    const on = service({ enabled: true, account: 'weldsuite' });
    const off = service();
    expect(matchesServiceFilter(on, { field: 'status', operator: 'is', value: 'on' })).toBe(true);
    expect(matchesServiceFilter(off, { field: 'status', operator: 'is', value: 'off' })).toBe(true);
    expect(matchesServiceFilter(on, { field: 'status', operator: 'is not', value: 'on' })).toBe(false);
    expect(matchesServiceFilter(on, { field: 'account', operator: 'is', value: 'workspace' })).toBe(false);
    expect(matchesServiceFilter(on, { field: 'category', operator: 'is', value: 'communication' })).toBe(true);
    expect(matchesServiceFilter(on, { field: 'other', operator: 'is', value: 'x' })).toBe(true);
    expect(matchesServiceFilter(on, { field: 'status', operator: 'is', value: null })).toBe(true);
  });

  it('searches name, company, country, data, category and uses', () => {
    const s = service();
    expect(matchesServiceSearch(strings, s, '  ')).toBe(true);
    expect(matchesServiceSearch(strings, s, 'technologies')).toBe(true);
    expect(matchesServiceSearch(strings, s, 'helpdesk replies')).toBe(true);
    expect(matchesServiceSearch(strings, s, strings.categories.communication)).toBe(true);
    expect(matchesServiceSearch(strings, s, 'shopify')).toBe(false);
  });
});
