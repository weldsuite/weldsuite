import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { getAppLucideIcon } from '@/lib/apps/app-registry';
import { getModuleKey, MODULE_CONFIGS } from './module-sidebar-configs';

describe('WeldBound module registration', () => {
  const config = MODULE_CONFIGS.weldbound!;

  it('is recognised as a module from its URL', () => {
    expect(getModuleKey('/weldbound')).toBe('weldbound');
    expect(getModuleKey('/weldbound/campaigns/bcmp_1/report')).toBe('weldbound');
  });

  it('lists the five sections, each gated on the object it reads, with settings left to workspace Settings', () => {
    const items = config.getMenuItems(en).flatMap((group) => group.items);
    expect(items.map((item) => [item.href, item.permission])).toEqual([
      ['/weldbound', 'bound_campaigns:read'],
      ['/weldbound/campaigns', 'bound_campaigns:read'],
      ['/weldbound/contacts', 'bound_contacts:read'],
      ['/weldbound/imports', 'bound_contacts:read'],
      ['/weldbound/templates', 'bound_templates:read'],
    ]);
  });

  it('translates the section names', () => {
    const titles = (language: typeof en) => config.getMenuItems(language).flatMap((group) => group.items.map((item) => item.title));
    expect(titles(en)).toEqual(['Overview', 'Campaigns', 'Contacts', 'Imports', 'Templates']);
    expect(titles(nl as unknown as typeof en)).toEqual(['Overzicht', 'Campagnes', 'Contacten', 'Imports', 'Sjablonen']);
  });

  it('has an icon', () => {
    expect(getAppLucideIcon('weldbound')).toBeDefined();
  });
});
