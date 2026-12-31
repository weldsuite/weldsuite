import * as React from 'react';
import { usePathname, useRouter } from '@/lib/router';
import {
  CreditCard,
  SunMoon,
  Users,
  User,
  Building,
  Shield,
  ShieldCheck,
  Key,
  Fingerprint,
  Landmark,
  Palette,
  Scale,
  Keyboard,
  Receipt,
  Bell,
  Box,
  SlidersHorizontal,
  LayoutTemplate,
  Phone,
  Plug,
  History,
  Monitor,
  Webhook,
  Sparkles,
  Globe,
  FileArchive,
} from 'lucide-react';
import { isDesktop } from '@/lib/desktop';
import { getAppLogo, getAppLucideIcon, resolveAppCode } from '@/lib/apps/app-registry';
import type { MenuGroupProps, MenuItemProps } from '@/components/app-sidebar-layout';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { Button } from '@weldsuite/ui/components/button';
import { useI18n } from '@/lib/i18n/provider';
import { isRouteOffered } from '@/lib/edition-routes';
import { isSettingsPathOffered } from '@/lib/personal-settings';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { isFeatureAvailable } from '@/lib/edition';
import { usePermissions } from '@weldsuite/permissions/react';

function makeAppLogoIcon(appCode: string, name: string) {
  return function AppLogoIcon({ className }: { className?: string }) {
    const logo = getAppLogo(appCode, 'light');
    if (logo) {
      return <img src={logo} alt={name} className={`${className ?? ''} grayscale opacity-70`} />;
    }
    const FallbackIcon = getAppLucideIcon(appCode);
    return <FallbackIcon className={className} />;
  };
}

// Every installed app with settings gets one entry here, at
// `/settings/apps/{appCode}`: this is the only place an app's settings are
// reached from (never the app's own sidebar or pages, see AGENTS.md).
// Built once so the icon components keep their identity across renders.
const APP_SETTINGS_ITEMS = [
  { appCode: 'weldbooks', title: 'WeldBooks', href: '/settings/apps/weldbooks' },
  { appCode: 'weldcalendar', title: 'WeldCalendar', href: '/settings/apps/weldcalendar' },
  { appCode: 'weldcrm', title: 'WeldCRM', href: '/settings/apps/weldcrm' },
  { appCode: 'welddesk', title: 'WeldDesk', href: '/settings/apps/welddesk' },
  { appCode: 'welddrive', title: 'WeldDrive', href: '/settings/apps/welddrive' },
  { appCode: 'weldflow', title: 'WeldFlow', href: '/settings/apps/weldflow' },
  { appCode: 'weldforms', title: 'WeldForms', href: '/settings/apps/weldforms' },
  { appCode: 'weldhr', title: 'WeldHR', href: '/settings/apps/weldhr' },
  { appCode: 'weldknow', title: 'WeldKnow', href: '/settings/apps/weldknow' },
  { appCode: 'weldmail', title: 'WeldMail', href: '/settings/apps/weldmail' },
  { appCode: 'weldmeet', title: 'WeldMeet', href: '/settings/apps/weldmeet' },
  { appCode: 'weldcommerce', title: 'WeldCommerce', href: '/settings/apps/weldcommerce' },
  { appCode: 'weldstash', title: 'WeldStash', href: '/settings/apps/weldstash' },
  { appCode: 'weldmerge', title: 'WeldMerge', href: '/settings/apps/weldmerge' },
  { appCode: 'weldpass', title: 'WeldPass', href: '/settings/apps/weldpass' },
  { appCode: 'weldpanel', title: 'WeldPanel', href: '/settings/apps/weldpanel' },
  { appCode: 'weldbound', title: 'WeldBound', href: '/settings/apps/weldbound' },
  { appCode: 'weldreach', title: 'WeldReach', href: '/settings/apps/weldreach' },
  { appCode: 'weldslides', title: 'WeldSlides', href: '/settings/apps/weldslides' },
  { appCode: 'social', title: 'WeldSocial', href: '/settings/apps/social' },
].map(({ appCode, title, href }) => ({ appCode, title, href, icon: makeAppLogoIcon(appCode, title) }));

// WeldSuite itself is always shown — it's the platform, not an installable app.
const WELDSUITE_SETTINGS_ITEM = {
  title: 'WeldSuite',
  href: '/settings/apps/weldsuite',
  icon: makeAppLogoIcon('weldsuite', 'WeldSuite'),
};

/**
 * Settings menu for the unified module sidebar (`MODULE_CONFIGS.settings`).
 * The Apps group lists the settings pages of installed apps, shown with the
 * app's own logo. The sidebar header is a back button that returns to the
 * page settings was opened from.
 */
export function useSettingsSidebarItems(enabled: boolean) {
  const { t } = useI18n();
  const ts = t.settings;
  const pathname = usePathname();
  const router = useRouter();
  const { data: apps, isError: appsFailed, refetch: refetchApps } = useInstalledApps();
  const { can } = usePermissions();
  const canManageAi = can('ai:manage');
  const canManageObjects = can('weldobjects:manage');
  const { isPersonal, hasMembers, hasAi } = usePersonalWorkspace();

  const installedAppCodes = React.useMemo(
    // Canonical codes, so a workspace still on a legacy code (`accounting`, `commerce`) gets its entry.
    () => new Set((apps ?? []).filter((app) => app.status === 'active').map((app) => resolveAppCode(app.appCode))),
    [apps],
  );

  const hasEntityApps = installedAppCodes.has('weldbooks') || installedAppCodes.has('weldhr');

  const handleBack = React.useCallback(() => {
    const url = sessionStorage.getItem('settings-return-url') || '/';
    sessionStorage.removeItem('settings-return-url');
    router.push(url);
  }, [router]);

  const menuGroups = React.useMemo<MenuGroupProps[]>(() => {
    if (!enabled) return [];

    const appsItems = [
      WELDSUITE_SETTINGS_ITEM,
      ...APP_SETTINGS_ITEMS
        // WeldStash's settings (replenishment) exist on the Kubernetes editions only, WeldCommerce is Rust-only.
        .filter(
          (item) =>
            installedAppCodes.has(item.appCode) &&
            (item.appCode !== 'weldstash' || isFeatureAvailable('stash-replenishment')) &&
            (item.appCode !== 'weldcommerce' || isFeatureAvailable('commerce')) &&
            (item.appCode !== 'weldpass' || isFeatureAvailable('weldpass-offline')),
        )
        // WeldDesk's own settings pages are listed in a column on its page
        // (app/settings/apps/welddesk/settings-nav.tsx), not here.
        .map(({ title, href, icon }): MenuItemProps => ({ title, href, icon })),
    ];

    const groups: MenuGroupProps[] = [
      {
        group: ts.general,
        items: [
          { title: ts.menu.profile, href: '/settings', icon: User, isActive: pathname === '/settings' },
          { title: ts.menu.appearance, href: '/settings/appearance', icon: SunMoon },
          { title: ts.menu.notifications, href: '/settings/notifications', icon: Bell },
          { title: ts.menu.shortcuts, href: '/settings/shortcuts', icon: Keyboard },
          { title: ts.menu.security, href: '/settings/security', icon: Shield },
          // Only visible inside the Electron desktop shell.
          ...(isDesktop() ? [{ title: ts.menu.desktopApp, href: '/settings/desktop', icon: Monitor }] : []),
        ],
      },
      {
        group: ts.menu.workspace,
        items: [
          { title: isPersonal ? ts.menu.members : ts.menu.teamMembers, href: '/settings/team', icon: Users },
          { title: ts.roles.title, href: '/settings/roles', icon: ShieldCheck },
          { title: ts.menu.sso, href: '/settings/sso', icon: Fingerprint },
          // Kubernetes editions with AI configured (hidden elsewhere by the edition check below).
          ...(canManageAi ? [{ title: ts.menu.ai, href: '/settings/ai', icon: Sparkles }] : []),
          // The EU edition only (ADR OPS-026; hidden elsewhere by the edition check below).
          { title: ts.menu.outsideEu, href: '/settings/outside-eu', icon: Globe },
          { title: ts.menu.plans, href: '/settings/plans', icon: CreditCard },
          { title: ts.menu.billing, href: '/settings/billing', icon: Receipt },
          { title: isPersonal ? ts.menu.workspaceDetails : ts.menu.businessSettings, href: '/settings/business', icon: Building, isActive: pathname === '/settings/business' || pathname === '/settings/general' },
          { title: ts.menu.brandKit, href: '/settings/brand-kit', icon: Palette },
          // WeldBooks entities and WeldHR payroll employers.
          ...(hasEntityApps
            ? [{ title: ts.menu.entities, href: '/settings/entities', icon: Landmark, isActive: (pathname ?? '').startsWith('/settings/entities') }]
            : []),
          { title: ts.menu.legalEntities, href: '/settings/legal-entities', icon: Scale, isActive: (pathname ?? '').startsWith('/settings/legal-entities') },
          { title: ts.menu.apiKeys, href: '/settings/api-keys', icon: Key },
          { title: ts.menu.webhooks, href: '/settings/webhooks', icon: Webhook },
          { title: ts.menu.customFields, href: '/settings/custom-fields', icon: SlidersHorizontal },
          { title: ts.menu.objectTemplates, href: '/settings/object-templates', icon: LayoutTemplate },
          // WeldObjects' builder; its pages are only of use to who may define objects.
          ...(canManageObjects
            ? [{ title: ts.menu.customObjects, href: '/settings/custom-objects', icon: Box, isActive: (pathname ?? '').startsWith('/settings/custom-objects') }]
            : []),
          { title: ts.menu.integrations, href: '/settings/integrations', icon: Plug },
          { title: ts.menu.phoneNumbers, href: '/settings/apps/phone-numbers', icon: Phone },
          { title: ts.menu.activityLog, href: '/settings/activity', icon: History },
          { title: ts.menu.dataExport, href: '/settings/export', icon: FileArchive },
        ],
      },
      {
        group: ts.menu.apps,
        items: appsItems,
      },
      ...(appsFailed
        ? [{
            group: '',
            items: [],
            customContent: (
              <div role="alert" className="space-y-2 px-2 text-sm">
                <p className="text-muted-foreground">{t.common.appsLoadFailed}</p>
                <Button variant="outline" size="sm" onClick={() => void refetchApps()}>{t.common.actions.retry}</Button>
              </div>
            ),
          }]
        : []),
    ];
    // Edition flags (4.F3): only pages this deployment serves (no billing,
    // SSO, integrations, … where the backend lacks them). Private people get no company pages.
    return groups.map((group) => ({
      ...group,
      items: group.items.filter((item) => isRouteOffered(item.href) && isSettingsPathOffered(item.href, { isPersonal, hasMembers, hasAi })),
    }));
  }, [enabled, ts, pathname, installedAppCodes, hasEntityApps, canManageAi, canManageObjects, isPersonal, hasMembers, hasAi, appsFailed, refetchApps, t]);

  const sidebarProps = React.useMemo(
    () => ({ appName: ts.title, showBackButton: true, onBack: handleBack }),
    [ts.title, handleBack],
  );

  return { menuGroups, sidebarProps };
}
