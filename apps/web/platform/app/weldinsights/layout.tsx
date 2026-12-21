import { useCan } from '@weldsuite/permissions/react';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';
import { AppHeader } from '@/components/layout/app-header';
import { ModuleContent } from '@/components/layout/module-content';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import { useAppAccess } from '@/hooks/use-app-access';
import { useI18n } from '@/lib/i18n/provider';

/**
 * WeldInsights layout: breadcrumb root, `AppHeader`, `ModuleContent`; gated on
 * the app being installed and on `weldinsights:dashboards:read`. What the
 * dashboard shows of each app depends on that app's own Analytics permission.
 */
export default function WeldInsightsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { t } = useI18n();
  const { isInstalled, isLoading } = useAppAccess('weldinsights');
  const canRead = useCan('weldinsights:dashboards:read');

  if (isLoading) return <RoutePendingSkeleton />;

  if (!isInstalled) {
    return <div className="flex h-screen items-center justify-center text-muted-foreground">{t.common.empty.appNotInstalled}</div>;
  }

  if (!canRead) {
    return <div className="flex h-screen items-center justify-center text-muted-foreground">{t.weldinsights.noAccess}</div>;
  }

  return (
    <BreadcrumbProvider defaultBreadcrumbs={[{ label: t.weldinsights.title, href: '/weldinsights' }]}>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <AppHeader />
        <ModuleContent className="min-h-0 overflow-y-auto">{children}</ModuleContent>
      </div>
    </BreadcrumbProvider>
  );
}
