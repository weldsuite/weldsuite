import { describe, it, expect } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { companyColumns } from '@/app/weldcrm/companies/config/company-grid-config';
import { personColumns } from '@/app/weldcrm/people/config/person-grid-config';
import {
  BUILT_IN_STATUS_NAMES,
  columnLabelKey,
  customerStatusLabel,
  isBuiltInStatus,
  isBuiltInStatusSlug,
  statusLabel,
  translateColumnNames,
} from './crm-labels';

type Tree = { [key: string]: string | Tree };

function lookup(tree: Tree, path: string): unknown {
  return path.split('.').reduce<unknown>((node, part) => (node as Tree | undefined)?.[part], tree);
}

describe('CRM labels', () => {
  const locales: Array<[string, Tree]> = [
    ['en', en as unknown as Tree],
    ['nl', nl as unknown as Tree],
  ];

  it.each(locales)('%s names every built-in company and person column', (_name, tree) => {
    const missing = [
      ...companyColumns.map((c) => columnLabelKey('companyColumns', c.id)),
      ...personColumns.map((c) => columnLabelKey('personColumns', c.id)),
    ].filter((key) => typeof lookup(tree, key) !== 'string');
    expect(missing).toEqual([]);
  });

  it.each(locales)('%s names every built-in customer status', (_name, tree) => {
    for (const slug of Object.keys(BUILT_IN_STATUS_NAMES)) {
      expect(lookup(tree, `crm.customerStatus.${slug}`), slug).toEqual(expect.any(String));
    }
  });

  it('names the built-in names the server gives them in English', () => {
    for (const [slug, name] of Object.entries(BUILT_IN_STATUS_NAMES)) {
      expect(lookup(en as unknown as Tree, `crm.customerStatus.${slug}`)).toBe(name);
    }
  });

  it('translates a workspace status while it keeps its built-in name', () => {
    const t = (path: string) => `t:${path}`;
    expect(isBuiltInStatus('churned')).toBe(true);
    expect(isBuiltInStatus('on_hold')).toBe(false);
    expect(statusLabel({ slug: 'churned', name: 'Churned' }, t)).toBe('t:crm.customerStatus.churned');
    // Renamed, a built-in status reads as the workspace named it.
    expect(statusLabel({ slug: 'churned', name: 'Lost' }, t)).toBe('Lost');
    // A workspace's own status keeps its name, whatever it is.
    expect(statusLabel({ slug: 'on_hold', name: 'Active' }, t)).toBe('Active');
  });

  it('translates built-in statuses by slug and keeps custom ones', () => {
    const t = (path: string) => `t:${path}`;
    expect(isBuiltInStatusSlug('active')).toBe(true);
    expect(customerStatusLabel('active', 'Active', t)).toBe('t:crm.customerStatus.active');
    expect(customerStatusLabel('vip', 'VIP client', t)).toBe('VIP client');
  });

  it('translates column names but not custom attributes', () => {
    const t = (path: string) => `t:${path}`;
    const [name, custom] = translateColumnNames(
      [
        { ...companyColumns[0]!, id: 'team.email' },
        { ...companyColumns[0]!, id: 'cf_1', name: 'My field', isCustom: true },
      ],
      'companyColumns',
      t,
    );
    expect(name!.name).toBe('t:crm.companyColumns.team_email');
    expect(custom!.name).toBe('My field');
  });
});
