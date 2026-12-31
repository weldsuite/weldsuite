import { ChartNoAxesCombined } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { isListedInStore, useAvailableApps } from '@/hooks/queries/use-settings-queries';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { isAppOffered } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

/**
 * The quiet link at the foot of every app's Analytics overview to the
 * cross-app dashboard (ADR EVT-023): "Open WeldInsights" when the workspace has
 * it and the member may open it, "See every app's numbers in WeldInsights" (to
 * its App Store page) when it is not installed. Nothing while the installed
 * apps load, so it does not flash the wrong one, nor for private people, whose
 * App Store does not have it.
 */
export function WeldInsightsLink() {
  const { t } = useI18n();
  const { data: apps, isLoading } = useInstalledApps();
  const { data: storeApps } = useAvailableApps();
  const canOpen = useCan('weldinsights:dashboards:read');

  if (isLoading || !apps || !isAppOffered('weldinsights')) return null;
  const installed = apps.some((app) => app.appCode === 'weldinsights' && app.status === 'active');
  if (installed && !canOpen) return null;
  const inStore = storeApps?.some((app) => app.code === 'weldinsights' && isListedInStore(app));
  if (!installed && !inStore) return null;

  return (
    <p className="text-sm text-muted-foreground">
      <Link
        href={installed ? '/weldinsights/overview' : '/appstore/weldinsights'}
        className="inline-flex items-center gap-1.5 rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChartNoAxesCombined className="h-4 w-4" aria-hidden="true" />
        {installed ? t.weldinsights.shellLink.open : t.weldinsights.shellLink.discover}
      </Link>
    </p>
  );
}
