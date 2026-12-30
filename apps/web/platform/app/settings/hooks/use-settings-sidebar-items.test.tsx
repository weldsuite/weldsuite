import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { getTranslations } from '@/lib/i18n';
import type { TranslationsType } from '@/lib/i18n/types';

const env = vi.hoisted(() => ({
  apps: [] as { appCode: string; status: string }[],
  denied: new Set<string>(),
  personal: { isPersonal: false, hasMembers: true, hasAi: true },
}));

vi.mock('@/lib/router', () => ({
  usePathname: () => '/settings',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/hooks/use-installed-apps', () => ({
  useInstalledApps: () => ({ data: env.apps }),
}));
vi.mock('@/hooks/use-personal-workspace', () => ({ usePersonalWorkspace: () => env.personal }));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: {
      settings: getTranslations('settings'),
      helpdesk: getTranslations('helpdesk'),
    } as unknown as TranslationsType,
  }),
}));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission) }),
}));

import { useSettingsSidebarItems } from './use-settings-sidebar-items';

function appTitles(): string[] {
  const { result } = renderHook(() => useSettingsSidebarItems(true));
  const apps = result.current.menuGroups.find((group) => group.items.some((item) => item.href === '/settings/apps/weldsuite'));
  return (apps?.items ?? []).map((item) => item.title);
}

beforeEach(() => {
  env.apps = [
    { appCode: 'weldstash', status: 'active' },
    { appCode: 'weldmail', status: 'active' },
  ];
});

afterEach(() => {
  env.denied.clear();
  env.personal = { isPersonal: false, hasMembers: true, hasAi: true };
  setRuntimeConfig(null);
});

describe('useSettingsSidebarItems WeldStash entry', () => {
  it('lists the WeldStash settings on the Rust editions', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'stash', 'mail'], unavailableFeatures: [] } as never);
    expect(appTitles()).toContain('WeldStash');
  });

  it('leaves WeldStash out when the app is not installed', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'stash', 'mail'], unavailableFeatures: [] } as never);
    env.apps = [{ appCode: 'weldmail', status: 'active' }];
    expect(appTitles()).not.toContain('WeldStash');
  });
});

describe('useSettingsSidebarItems WeldCommerce entry', () => {
  beforeEach(() => {
    env.apps = [
      { appCode: 'weldcommerce', status: 'active' },
      { appCode: 'weldmail', status: 'active' },
    ];
  });

  it('lists the WeldCommerce settings on the Rust editions, where the module exists', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'commerce', 'mail'], unavailableFeatures: [] } as never);
    expect(appTitles()).toContain('WeldCommerce');
  });

  it('leaves WeldCommerce out when the app is not installed', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'commerce', 'mail'], unavailableFeatures: [] } as never);
    env.apps = [{ appCode: 'weldmail', status: 'active' }];
    expect(appTitles()).not.toContain('WeldCommerce');
  });
});

describe('useSettingsSidebarItems Custom Objects entry', () => {
  function workspaceHrefs(): string[] {
    const { result } = renderHook(() => useSettingsSidebarItems(true));
    return result.current.menuGroups.flatMap((group) => group.items.map((item) => item.href));
  }

  it('lists the page next to custom fields and object templates', () => {
    const hrefs = workspaceHrefs();
    expect(hrefs.indexOf('/settings/custom-objects')).toBe(hrefs.indexOf('/settings/object-templates') + 1);
  });

  it('leaves it out for who may not define objects', () => {
    env.denied.add('weldobjects:manage');
    expect(workspaceHrefs()).not.toContain('/settings/custom-objects');
  });
});

describe('useSettingsSidebarItems for private people', () => {
  const EU = {
    backend: 'rust',
    modules: ['core', 'mail'],
    unavailableFeatures: [],
    ai: { defaultProvider: 'mistral', providers: [{ id: 'mistral', keySources: ['weldsuite'], region: 'eu' }] },
  } as never;

  const workspacePages = (): string[] => {
    const { result } = renderHook(() => useSettingsSidebarItems(true));
    return (result.current.menuGroups[1]?.items ?? []).map((item) => item.title);
  };

  it('leaves the company pages out of a family', () => {
    env.personal = { isPersonal: true, hasMembers: true, hasAi: true };
    setRuntimeConfig(EU);
    expect(workspacePages()).toEqual([
      'Members',
      'AI',
      'Services outside the EU',
      'Plans',
      'Billing',
      'Workspace details',
      'Data export',
    ]);
  });

  it('has no members and no AI on the free plan of one person', () => {
    env.personal = { isPersonal: true, hasMembers: false, hasAi: false };
    setRuntimeConfig(EU);
    expect(workspacePages()).toEqual(['Services outside the EU', 'Plans', 'Billing', 'Workspace details', 'Data export']);
  });

  it('keeps every page of a company', () => {
    expect(workspacePages()).toEqual(
      expect.arrayContaining(['Team members', 'Roles & permissions', 'Single sign-on', 'Business settings', 'API keys', 'Integrations', 'Activity log']),
    );
  });

  it('shows WeldCalendar only where a calendar can be connected', () => {
    env.personal = { isPersonal: true, hasMembers: false, hasAi: true };
    env.apps = [{ appCode: 'weldcalendar', status: 'active' }];
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'calendar'], unavailableFeatures: ['google-calendar-sync', 'microsoft-calendar-sync'] } as never);
    expect(appTitles()).not.toContain('WeldCalendar');
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'calendar'], unavailableFeatures: [] } as never);
    expect(appTitles()).toContain('WeldCalendar');
  });
});
