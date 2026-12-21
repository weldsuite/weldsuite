import { useMemo } from 'react';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { getAppPermissionObjects } from '@/lib/apps/app-permission-objects';
import { isAppOffered } from '@/lib/edition';
import { INSIGHT_APPS, type InsightApp } from '../lib/insight-apps';

/**
 * The apps that get a section on the dashboard: installed in the workspace,
 * offered by this deployment, openable by the member and with `<app>:analytics:read`
 * granted. The objects that open an app leave out `analytics` itself, so the
 * Analytics grant alone doesn't count as being able to open it.
 */
export function useInsightApps(): { apps: InsightApp[]; isLoading: boolean } {
  const { data: installed, isLoading: installedLoading } = useInstalledApps();
  const permissions = usePermissionsMaybe();
  const permissionsLoading = !permissions || permissions.isLoading;

  const apps = useMemo(() => {
    if (!permissions || permissions.isLoading || !installed) return [];
    const installedCodes = new Set(installed.filter((app) => app.status === 'active').map((app) => app.appCode));
    return INSIGHT_APPS.filter(({ app }) => {
      if (!installedCodes.has(app) || !isAppOffered(app)) return false;
      if (permissions.isOwner) return true;
      const opens = getAppPermissionObjects(app).filter((object) => object !== 'analytics');
      return permissions.can(`${app}:analytics:read`) && permissions.hasAnyObject(opens, app);
    });
  }, [installed, permissions]);

  return { apps, isLoading: installedLoading || permissionsLoading };
}
