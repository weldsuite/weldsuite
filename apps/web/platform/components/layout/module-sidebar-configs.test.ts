import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { getModuleKey, MODULE_CONFIGS } from './module-sidebar-configs';

describe('module sidebars', () => {
  // AGENTS.md, "App settings live in Settings": an app's settings are reached
  // only from Settings → Apps (`/settings/apps/{appCode}`), never from the
  // app's own menu.
  it.each(Object.keys(MODULE_CONFIGS).filter((key) => key !== 'settings'))('%s has no settings item', (key) => {
    const groups = MODULE_CONFIGS[key]!.getMenuItems(en);
    expect(groups.map((group) => group.group)).not.toContain(en.navigation.moduleSidebar.groups.settings);
    for (const item of groups.flatMap((group) => group.items)) {
      expect(item.href).not.toMatch(/^\/settings(\/|$)/);
      expect(item.href).not.toMatch(/\/settings(\/|$|\?)/);
    }
  });

  it('keeps WeldBooks fiscal periods, month-end work, in the app', () => {
    const hrefs = MODULE_CONFIGS.weldbooks!.getMenuItems(en).flatMap((group) => group.items.map((item) => item.href));
    expect(hrefs).toContain('/weldbooks/fiscal-periods');
  });
});

describe('the WeldCRM menu', () => {
  it('links the Analytics overview for those who may read its numbers', () => {
    const items = MODULE_CONFIGS.weldcrm!.getMenuItems(en).flatMap((group) => group.items);
    const analytics = items.find((item) => item.href === '/weldcrm/analytics');
    expect(analytics?.title).toBe('Analytics');
    expect(analytics?.permission).toBe('weldcrm:analytics:read');
  });

  it('shows Companies and People to those who may read them (TASK-899)', () => {
    const items = MODULE_CONFIGS.weldcrm!.getMenuItems(en).flatMap((group) => group.items);
    const permissionOf = (href: string) => items.find((item) => item.href === href)?.permission;
    expect(permissionOf('/weldcrm/companies')).toBe('companies:read');
    expect(permissionOf('/weldcrm/people')).toBe('people:read');
  });
});

describe('the WeldBooks menu', () => {
  const groups = () => MODULE_CONFIGS.weldbooks!.getMenuItems(en);
  const hrefs = () => groups().flatMap((group) => group.items.map((item) => item.href));

  it('leads with Overview and To process, with no heading over them', () => {
    const [first] = groups();
    expect(first?.group).toBe('');
    expect(first?.items.map((item) => item.href)).toEqual([
      '/weldbooks/today',
      '/weldbooks/today/questions',
      '/weldbooks/today/done',
      '/weldbooks',
      '/weldbooks/to-process',
    ]);
  });

  it('follows the owner-first order and names the accountant\'s books last before tax', () => {
    const g = en.navigation.moduleSidebar.groups;
    expect(groups().map((group) => group.group)).toEqual(['', g.sales, g.purchases, g.bank, g.contacts, g.reports, g.accountant, g.tax]);
  });

  it('turns credit notes into a filter of Invoices and customers and suppliers into one list', () => {
    expect(hrefs()).not.toContain('/weldbooks/credit-notes');
    expect(hrefs()).not.toContain('/weldbooks/customers');
    expect(hrefs()).not.toContain('/weldbooks/suppliers');
    expect(hrefs()).toContain('/weldbooks/contacts');
  });

  it('lists Quotes and Unbilled time under Sales, and leaves out what does not exist yet: pay bills', () => {
    const sales = groups().find((group) => group.group === en.navigation.moduleSidebar.groups.sales);
    expect(sales?.items.map((item) => item.href)).toContain('/weldbooks/quotes');
    expect(sales?.items.map((item) => item.href)).toContain('/weldbooks/time/unbilled');
    for (const later of ['/weldbooks/pay-bills']) {
      expect(hrefs()).not.toContain(later);
    }
  });

  it('adds Cash flow and General ledger, which no menu reached before', () => {
    expect(hrefs()).toContain('/weldbooks/reports/cash-flow');
    expect(hrefs()).toContain('/weldbooks/reports/general-ledger');
  });

  it('keeps the US tax group as it was', () => {
    const tax = groups().find((group) => group.group === en.navigation.moduleSidebar.groups.tax);
    expect(tax?.items.map((item) => item.href)).toEqual([
      '/weldbooks/sales-tax',
      '/weldbooks/sales-tax/certificates',
      '/weldbooks/sales-tax/nexus',
      '/weldbooks/form-1099',
      '/weldbooks/tax-calendar',
    ]);
  });

  it('names the Dutch menu in the glossary words', async () => {
    const { nl } = await import('@weldsuite/i18n/locales/nl');
    const titles = MODULE_CONFIGS.weldbooks!.getMenuItems(nl as unknown as typeof en).flatMap((group) => group.items.map((item) => item.title));
    for (const word of ['Te verwerken', 'Inbox', 'Inkoopfacturen en bonnen', 'Contacten', 'Grootboekrekeningen', 'Memoriaal']) {
      expect(titles).toContain(word);
    }
    const dutchGroups = MODULE_CONFIGS.weldbooks!.getMenuItems(nl as unknown as typeof en).map((group) => group.group);
    expect(dutchGroups).toContain('Bank');
    expect(dutchGroups).toContain('Boekhouder');
  });
});

describe('getModuleKey', () => {
  it('maps module paths to their module', () => {
    expect(getModuleKey('/weldcrm/companies')).toBe('weldcrm');
    expect(getModuleKey('/weldsheets/sh_123')).toBe('weldsheets');
    expect(getModuleKey('/welddocs/doc_123')).toBe('welddocs');
    expect(getModuleKey('/')).toBe('home');
  });

  it('gives settings the unified sidebar', () => {
    expect(getModuleKey('/settings')).toBe('settings');
    expect(getModuleKey('/settings/apps/weldhr')).toBe('settings');
  });

  it('keys custom objects by slug, on the list and on a record', () => {
    expect(getModuleKey('/objects/machines')).toBe('object:machines');
    expect(getModuleKey('/objects/machines/rec_123')).toBe('object:machines');
  });

  it('keys hosted WeldApps by code', () => {
    expect(getModuleKey('/apps/time-tracker/reports')).toBe('user-app:time-tracker');
  });

  it('leaves pages without a module sidebar unmapped', () => {
    expect(getModuleKey('/appstore')).toBeNull();
    expect(getModuleKey('/documents/file_1')).toBeNull();
    expect(getModuleKey('/objects')).toBeNull();
  });
});

describe('the WeldStash menu', () => {
  const groupsFor = (path: string) => {
    window.history.pushState({}, '', path);
    return MODULE_CONFIGS.weldstash!.getMenuItems(en);
  };
  const activeFor = (path: string) =>
    groupsFor(path)
      .flatMap((group) => group.items)
      .filter((item) => item.isActive)
      .map((item) => item.href);

  it('opens on what needs a person, with the assistant’s own group', () => {
    const groups = groupsFor('/weldstash');
    expect(groups.map((group) => group.items.map((item) => item.href))).toEqual([
      ['/weldstash', '/weldstash/shipping', '/weldstash/stock', '/weldstash/buying', '/weldstash/warehouse', '/weldstash/analytics'],
      ['/weldstash/questions', '/weldstash/done'],
    ]);
  });

  it('highlights the area a record screen belongs to', () => {
    expect(activeFor('/weldstash')).toEqual(['/weldstash']);
    expect(activeFor('/weldstash/products')).toEqual(['/weldstash/stock']);
    expect(activeFor('/weldstash/purchase-orders/po_1')).toEqual(['/weldstash/buying']);
    expect(activeFor('/weldstash/pick-lists')).toEqual(['/weldstash/shipping']);
    expect(activeFor('/weldstash/warehouses')).toEqual(['/weldstash/warehouse']);
  });
});
