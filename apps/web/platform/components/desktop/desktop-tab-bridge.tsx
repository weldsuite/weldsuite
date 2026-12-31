import { useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from '@/lib/router';
import { getDesktop } from '@/lib/desktop';
import { appIconPng } from '@/lib/apps/app-icon-png';
import { appFromPathname } from '@/lib/apps/current-app';
import { getAppLogo } from '@/lib/apps/app-registry';
import { railAppHref } from '@/lib/apps/rail-apps';
import { useAppRailBadges } from '@/hooks/use-sidebar-badges';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { publicLink, useWorkspaceUrlState } from '@/lib/workspace-url-rewrite';
import type { InstalledApp } from '@/lib/api/apps';

/** The apps with an unread count (`useAppRailBadges`). */
const BADGE_APPS = ['weldmail', 'weldchat', 'welddesk'] as const;

/** The tabs a new install starts with pinned, when the workspace has them. */
const DEFAULT_PINS = ['weldmail', 'weldchat'] as const;

/** The logo of the app a page belongs to; a WeldApp brings its own image. */
function logoFor(app: string | null, installedApps: readonly InstalledApp[]): string | null {
  if (!app) return null;
  const logo = getAppLogo(app, 'light');
  if (logo) return logo;
  const icon = installedApps.find((installed) => installed.appCode === app)?.icon;
  return icon && /^(?:https?:|\/|data:image\/)/.test(icon) ? icon : null;
}

/** The logo as a PNG: undefined while it's being drawn, null when there is none. */
function useAppIcon(logo: string | null): string | null | undefined {
  const [icon, setIcon] = useState<{ logo: string; png: string | null } | null>(null);
  useEffect(() => {
    if (!logo) return;
    let current = true;
    void appIconPng(logo).then((png) => {
      if (current) setIcon({ logo, png });
    });
    return () => {
      current = false;
    };
  }, [logo]);
  if (!logo) return null;
  return icon?.logo === logo ? icon.png : undefined;
}

/**
 * Tells the desktop app about this page for its tab: the app and its icon,
 * what is unread, and where the rail ends so the title bar's line starts
 * there. Renders nothing, and does nothing in a browser or an older shell.
 *
 * `rail`: the page has the app rail (full-screen tools don't).
 */
export function DesktopTabBridge({ rail = true }: Readonly<{ rail?: boolean }>) {
  // The shell never changes while the page is open, so this is stable.
  return getDesktop()?.tabs ? <TabBridge rail={rail} /> : null;
}

function TabBridge({ rail }: Readonly<{ rail: boolean }>) {
  const router = useRouter();
  const pathname = usePathname();
  const { activeRef } = useWorkspaceUrlState();
  const { data: installedApps } = useInstalledApps();
  const badgeCountFor = useAppRailBadges();

  const app = pathname.startsWith('/apps/') ? (pathname.split('/')[2] ?? null) : appFromPathname(pathname);
  const icon = useAppIcon(logoFor(app, installedApps ?? []));
  const unread = BADGE_APPS.filter((code) => (badgeCountFor(code) ?? 0) > 0).join(' ');
  const newTabUrl = useMemo(() => (activeRef ? publicLink('/new-tab') : `${window.location.origin}/new-tab`), [activeRef]);

  const panelUrl = useMemo(() => (activeRef && getDesktop()?.browser ? publicLink('/browser-panel') : undefined), [activeRef]);

  useEffect(() => {
    const report = () => {
      const railWidth = rail ? (document.querySelector('[data-testid="app-sidebar"]')?.getBoundingClientRect().width ?? 0) : 0;
      getDesktop()?.tabs?.update({
        app,
        icon,
        railWidth,
        unreadApps: unread ? unread.split(' ') : [],
        newTabUrl,
        ...(panelUrl && { panelUrl }),
      });
    };
    report();
    // The rail hides on a narrow or zoomed-in window.
    window.addEventListener('resize', report);
    return () => window.removeEventListener('resize', report);
  }, [app, icon, unread, newTabUrl, panelUrl, rail]);

  useEffect(() => getDesktop()?.tabs?.onNavigate((path) => router.push(path)), [router]);

  useEffect(() => {
    if (!installedApps || !activeRef) return;
    const pins = DEFAULT_PINS.flatMap((code) => installedApps.filter((installed) => installed.appCode === code));
    if (pins.length === 0) return;
    let current = true;
    void Promise.all(
      pins.map(async ({ appCode, name }) => ({
        url: publicLink(railAppHref(appCode)),
        title: name,
        icon: await appIconPng(getAppLogo(appCode, 'light') ?? ''),
        app: appCode,
      })),
    ).then((tabs) => {
      if (current) void getDesktop()?.tabs?.pinDefaults(tabs);
    });
    return () => {
      current = false;
    };
  }, [installedApps, activeRef]);

  return null;
}
