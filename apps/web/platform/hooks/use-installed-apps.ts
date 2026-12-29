
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { useCan, useCanAny } from '@weldsuite/permissions/react';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useInstalledUserApps } from '@/hooks/queries/use-user-apps-queries';
import { useCustomObjects } from '@/hooks/queries/use-custom-objects-queries';
import { usePreviewInstalledAppsOverride } from '@/contexts/preview-installed-apps-context';
import type { InstalledApp } from '@/lib/api/apps';
import { getAppName } from '@/lib/apps/app-registry';
import { isAppOffered } from '@/lib/edition';
import { SHELL_QUERY_STALE_TIME_MS } from '@/lib/query-client';

// Client-side app name mapping (matches server-side APP_CATALOG)
const APP_NAMES: Record<string, string> = {
  weldcrm: 'WeldCRM',
  welddesk: 'WeldDesk',
  weldmail: 'WeldMail',
  weldflow: 'WeldFlow',
  weldconnect: 'WeldConnect',
  weldhost: 'WeldHost',
  weldstash: 'WeldStash',
  weldcommerce: 'WeldCommerce',
  weldbooks: 'WeldBooks',
  social: 'WeldSocial',
  weldchat: 'WeldChat',
  weldmeet: 'WeldMeet',
  weldcalendar: 'WeldCalendar',
  welddrive: 'WeldDrive',
  welddata: 'WeldData',
  weldknow: 'WeldKnow',
  weldads: 'WeldAds',
  weldpass: 'WeldPass',
  weldreach: 'WeldReach',
  weldbound: 'WeldBound',
  weldsheets: 'WeldSheets',
  weldsign: 'WeldSign',
  weldpanel: 'WeldPanel',
  weldmerge: 'WeldMerge',
  weldinsights: 'WeldInsights',
  weldforms: 'WeldForms',
  welddocs: 'WeldDocs',
  weldboard: 'WeldBoard',
  weldslides: 'WeldSlides',
  weldphotos: 'WeldPhotos',
  weldvpn: 'WeldVPN',
  weldhr: 'WeldHR',
  weldcall: 'WeldCall',
  weldagent: 'WeldAgent',
};

/** Display name of a first-party app code, or null for a code that isn't one. */
export function getFirstPartyAppName(code: string): string | null {
  return Object.prototype.hasOwnProperty.call(APP_NAMES, code) ? APP_NAMES[code] : null;
}

export const installedAppsKeys = {
  // Prefix used by mutation hooks to invalidate every workspace's list.
  all: ['installed-apps'] as const,
  // The actual query is scoped by the active Clerk org so one workspace's
  // apps never hydrate into another's cache after a switch.
  byOrg: (orgId: string | null | undefined) => ['installed-apps', orgId ?? 'none'] as const,
};

const noRefetch = () => undefined;

/**
 * Client-side hook to fetch installed apps.
 * Fetches app codes from the worker API and constructs InstalledApp objects.
 */
export function useInstalledApps() {
  const previewApps = usePreviewInstalledAppsOverride();
  if (previewApps) {
    return { data: previewApps, isLoading: false, isError: false, refetch: noRefetch };
  }

  // Reads from app-api (the new unified backend) rather than the legacy
  // api-worker — completing the installed-apps consolidation. app-api serves
  // GET /api/dashboard/installed-apps from the same workspace_installed_apps
  // tenant table the install path writes to.
  const { getClient } = useAppApiClient();
  const { orgId } = useAuth();

  const systemAppsQuery = useQuery<InstalledApp[]>({
    queryKey: installedAppsKeys.byOrg(orgId),
    enabled: !!orgId,
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: string[] }>('/dashboard/installed-apps');
      const codes = res?.data || [];
      // De-dupe defensively so the same app never renders twice in the sidebar.
      const seen = new Set<string>();
      const apps: InstalledApp[] = [];
      for (const code of codes) {
        if (seen.has(code)) continue;
        seen.add(code);
        apps.push({
          id: code,
          workspaceId: '',
          appCode: code,
          // A legacy code (`accounting`, `wms`) still gets its app's own name.
          name: APP_NAMES[code] ?? getAppName(code, code.charAt(0).toUpperCase() + code.slice(1)),
          status: 'active',
          installedAt: new Date().toISOString(),
          displayOrder: apps.length,
          appType: 'system',
        });
      }
      return apps;
    },
    // The persisted cache renders the sidebar instantly on load, then a
    // background refetch revalidates the apps list. The short window keeps the
    // many components that read this list from each fetching it on mount.
    staleTime: SHELL_QUERY_STALE_TIME_MS,
  });

  // WeldApps / WeldObjects need weldapps:read and weldobjects:read|manage.
  // Guests and restricted roles fail those with 403 — skip the request when
  // the user cannot read them so PlatformShell/AppAccessGuard stay fast.
  const canReadUserApps = useCan('weldapps:read');
  const canReadObjects = useCanAny(['weldobjects:read', 'weldobjects:manage']);

  // WeldApps — workspace-created apps installed alongside the first-party
  // system apps. Merged in here (rather than in every consumer) so the
  // sidenav, mobile sidebar, and app-access guard all see one combined list.
  const userAppsQuery = useInstalledUserApps(canReadUserApps);

  // WeldObjects — user-defined custom objects surface as their OWN sidebar
  // entries ("Machines"), not nested under a WeldObjects module. Only `active`
  // objects appear; drafts are visible in Settings until they're ready.
  const customObjectsQuery = useCustomObjects({
    status: 'active',
    enabled: canReadObjects,
  });

  const data = useMemo<InstalledApp[] | undefined>(() => {
    // Mirror the "wait for the real fetch" semantics AppAccessGuard depends
    // on: don't synthesize a combined `[]` before the system-apps query has
    // actually resolved once.
    if (!systemAppsQuery.data) return systemAppsQuery.data;

    // Prefer hosted WeldApps over first-party system rows when the same
    // sidenav code exists in both (an official hosted app that adopted a
    // first-party install).
    const merged: InstalledApp[] = [];
    const seenCodes = new Set<string>();

    for (const userApp of userAppsQuery.data ?? []) {
      if (seenCodes.has(userApp.appCode)) continue;
      seenCodes.add(userApp.appCode);
      merged.push({
        id: userApp.userAppId,
        workspaceId: '',
        appCode: userApp.appCode,
        name: userApp.name,
        icon: userApp.icon ?? undefined,
        status: 'active',
        installedAt: new Date().toISOString(),
        displayOrder: merged.length,
        appType: 'user',
      });
    }

    for (const systemApp of systemAppsQuery.data) {
      if (seenCodes.has(systemApp.appCode)) continue;
      // Edition flags (4.F3): an app whose module this deployment doesn't serve stays hidden.
      if (!isAppOffered(systemApp.appCode)) continue;
      seenCodes.add(systemApp.appCode);
      merged.push(systemApp);
    }

    // Custom objects are keyed by slug in the same `appCode` namespace, so a
    // slug colliding with an installed app would render twice. The reserved-slug
    // list in the create schema blocks the first-party codes; this guard covers
    // a collision with a WeldApp code, which no schema can know about ahead of
    // time. The app wins — it was there first.
    for (const object of customObjectsQuery.data ?? []) {
      if (seenCodes.has(object.slug)) continue;
      seenCodes.add(object.slug);
      merged.push({
        id: object.id,
        workspaceId: '',
        appCode: object.slug,
        name: object.labelPlural,
        icon: object.icon,
        status: 'active',
        installedAt: new Date().toISOString(),
        displayOrder: merged.length,
        appType: 'object',
      });
    }

    return merged;
  }, [systemAppsQuery.data, userAppsQuery.data, customObjectsQuery.data]);

  return {
    data,
    isLoading:
      systemAppsQuery.isLoading || userAppsQuery.isLoading || customObjectsQuery.isLoading,
    // Failed with nothing to show: not the same as a workspace without apps.
    isError: systemAppsQuery.isError && !systemAppsQuery.data,
    refetch: systemAppsQuery.refetch,
  };
}
