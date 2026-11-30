import { describe, it, expect } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { companyColumns } from '@/app/weldcrm/companies/config/company-grid-config';
import { personColumns } from '@/app/weldcrm/people/config/person-grid-config';
import { CUSTOMER_STATUS_OPTIONS } from '@/app/settings/weldcrm/customer-statuses/constants';
import {
  columnLabelKey,
  customerStatusLabel,
  isBuiltInStatusSlug,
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
    for (const option of CUSTOMER_STATUS_OPTIONS) {
      expect(lookup(tree, `crm.customerStatus.${option.value}`), option.value).toEqual(expect.any(String));
    }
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
