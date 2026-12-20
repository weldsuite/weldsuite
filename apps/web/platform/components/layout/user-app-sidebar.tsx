import type { ComponentType } from 'react';
import { Puzzle } from 'lucide-react';
import type { MenuGroupProps, AppLogo } from '@/components/app-sidebar-layout';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import { getAppLogoConfig, getAppLucideIcon } from '@/lib/apps/app-registry';
import { UserAppIcon, userAppIconSrc } from '@/components/apps/user-app-icon';
import type { ModuleSidebarConfig } from './module-sidebar-configs';

/** Manifest navigation item shape (from weldapp.json → installed app manifest). */
export interface UserAppNavItem {
  id: string;
  label: string;
  path: string;
  icon?: string;
  permission?: string;
  group?: string;
}

function navIcon(name?: string): ComponentType<{ className?: string }> {
  if (!name) return Puzzle;
  const iconName = name;
  return function UserAppNavIcon({ className }: { className?: string }) {
    return (
      <LucideDynamicIcon
        name={iconName}
        className={className}
        fallback={<Puzzle className={className} />}
      />
    );
  };
}

function appMarkIcon(icon?: string | null, appCode?: string): ComponentType<{ className?: string }> {
  if (icon && userAppIconSrc(icon)) {
    return function UserAppLogoIcon({ className }: { className?: string }) {
      return <UserAppIcon icon={icon} className={className ?? 'h-5 w-5'} />;
    };
  }
  if (icon) return navIcon(icon);
  return appCode ? getAppLucideIcon(appCode) : Puzzle;
}

function appMarkLogo(icon?: string | null, appCode?: string): AppLogo | undefined {
  const src = userAppIconSrc(icon);
  if (src) {
    return { iconLight: src, iconDark: src };
  }
  return appCode ? getAppLogoConfig(appCode) : undefined;
}

/** Normalize manifest path to a platform href under `/apps/{code}`. */
export function userAppNavHref(appCode: string, path: string): string {
  const normalized = path.trim() || '/';
  if (normalized === '/') return `/apps/${appCode}`;
  const withSlash = normalized.startsWith('/') ? normalized : `/${normalized}`;
  return `/apps/${appCode}${withSlash}`;
}

/**
 * Build a ModuleSidebarConfig from a hosted WeldApp's declared `navigation`.
 * Apps declare items only — the platform renders UnifiedModuleSidebar.
 * When navigation is missing (older deploys), fall back to a single Home item
 * so the module chrome is never an empty panel.
 */
export function buildUserAppSidebarConfig(input: {
  appCode: string;
  name: string;
  icon?: string | null;
  navigation?: UserAppNavItem[] | null;
  defaultGroupLabel?: string;
}): ModuleSidebarConfig {
  const appIcon = appMarkIcon(input.icon, input.appCode);
  const appLogo = appMarkLogo(input.icon, input.appCode);
  const defaultGroup = input.defaultGroupLabel ?? 'General';

  return {
    appName: input.name,
    appIcon,
    appLogo,
    getMenuItems: (t) => {
      const items =
        input.navigation && input.navigation.length > 0
          ? input.navigation
          : [
              {
                id: 'home',
                label: t.navigation.home,
                path: '/',
                icon: userAppIconSrc(input.icon) ? 'LayoutDashboard' : (input.icon ?? 'LayoutDashboard'),
              },
            ];
      const groups = new Map<string, MenuGroupProps['items']>();
      for (const item of items) {
        const group = item.group?.trim() || defaultGroup;
        const list = groups.get(group) ?? [];
        list.push({
          id: item.id,
          title: item.label,
          href: userAppNavHref(input.appCode, item.path),
          icon: navIcon(item.icon),
          permission: item.permission,
        });
        groups.set(group, list);
      }
      return Array.from(groups.entries()).map(([group, groupItems]) => ({
        group,
        items: groupItems,
      }));
    },
  };
}

/** Extract app-relative path from `/apps/{code}…` platform pathname. */
export function userAppRelativePath(pathname: string, appCode: string): string {
  const prefix = `/apps/${appCode}`;
  if (pathname === prefix || pathname === `${prefix}/`) return '/';
  if (pathname.startsWith(`${prefix}/`)) {
    return `/${pathname.slice(prefix.length + 1)}`.replace(/(?<!\/)\/+$/, '') || '/';
  }
  return '/';
}

/** True when pathname is under `/apps/{code}` (with optional subpaths). */
export function isUserAppPath(pathname: string): string | null {
  const match = /^\/apps\/([a-z][a-z0-9-]*)(?:\/|$)/.exec(pathname);
  return match?.[1] ?? null;
}
