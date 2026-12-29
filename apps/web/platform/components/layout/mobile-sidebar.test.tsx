import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { InstalledApp } from '@/lib/api/apps';
import { MobileSidebar } from './mobile-sidebar';

const state = vi.hoisted(() => ({
  savedOrder: null as string[] | null,
  agentOffered: true,
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/weldcrm',
}));

vi.mock('@/hooks/use-menu-pathname', () => ({ useMenuPathname: () => '/weldcrm' }));

vi.mock('@/contexts/mobile-nav-context', () => ({
  useMobileNav: () => ({ isOpen: true, setIsOpen: vi.fn(), moduleMenuItems: [], moduleInfo: null }),
}));

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ signOut: vi.fn() }),
  useOrganization: () => ({ organization: { id: 'org_test', name: 'Test' } }),
  useOrganizationList: () => ({ userMemberships: { data: [] }, setActive: vi.fn() }),
}));

vi.mock('@/providers/settings-provider', () => ({
  useSettings: () => ({ openSettings: vi.fn() }),
}));

vi.mock('@/hooks/use-sidebar-badges', () => ({
  useAppRailBadges: () => () => undefined,
}));

vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useBetaAppCodes: () => ({ data: new Set<string>() }),
  useCanManageApps: () => ({ data: true }),
}));

vi.mock('@/hooks/queries/use-ui-preference', () => ({
  useSidebarAppOrder: () => ({ order: state.savedOrder, setOrder: vi.fn(), isLoaded: true }),
}));

vi.mock('@/hooks/use-theme', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));

vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isModuleOffered: (module: string) => (module === 'agent' ? state.agentOffered : true),
}));

vi.mock('@/components/partner/partner-portal-link', () => ({
  PartnerPortalMobileEntry: () => null,
}));

function app(appCode: string, name: string, displayOrder: number): InstalledApp {
  return {
    id: `wsa_${appCode}`,
    workspaceId: 'ws_1',
    appCode,
    name,
    status: 'active',
    installedAt: '2026-01-01T00:00:00.000Z',
    displayOrder,
    appType: 'system',
  };
}

const installedApps = [app('weldcrm', 'WeldCRM', 0), app('weldmail', 'WeldMail', 1)];

/** The rail's buttons top to bottom, by their titles. */
function railTitles(): string[] {
  return Array.from(document.querySelectorAll('button[title]')).map((b) => b.getAttribute('title') ?? '');
}

describe('MobileSidebar app rail', () => {
  beforeEach(() => {
    state.savedOrder = null;
    state.agentOffered = true;
  });

  it('puts WeldAgent where the user dragged it on the desktop rail', () => {
    state.savedOrder = ['weldcrm', 'weldagent', 'weldmail'];
    render(<MobileSidebar installedApps={installedApps} />);

    expect(railTitles()).toEqual([
      en.navigation.home,
      'WeldCRM',
      en.navigation.aiAgents,
      'WeldMail',
      en.navigation.appStore,
    ]);
  });

  it('lists WeldAgent after the installed apps when the user never reordered', () => {
    render(<MobileSidebar installedApps={installedApps} />);

    expect(railTitles()).toEqual([
      en.navigation.home,
      'WeldCRM',
      'WeldMail',
      en.navigation.aiAgents,
      en.navigation.appStore,
    ]);
  });

  it('leaves WeldAgent out when the edition has no agent module', () => {
    state.agentOffered = false;
    render(<MobileSidebar installedApps={installedApps} />);

    expect(railTitles()).not.toContain(en.navigation.aiAgents);
  });

  it('says when the apps could not be loaded and tries again', () => {
    const onRetryApps = vi.fn();
    render(<MobileSidebar installedApps={[]} onRetryApps={onRetryApps} />);

    fireEvent.click(screen.getByRole('button', { name: /could not be loaded/ }));
    expect(onRetryApps).toHaveBeenCalledTimes(1);
  });
});
