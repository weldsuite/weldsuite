import { useCan } from '@weldsuite/permissions/react';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';
import { AppHeader } from '@/components/layout/app-header';
import { ModuleContent } from '@/components/layout/module-content';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import { useAppAccess } from '@/hooks/use-app-access';
import { useI18n } from '@/lib/i18n/provider';

/**
 * WeldBound layout: breadcrumb root, `AppHeader`, `ModuleContent`, gated on the
 * app being installed and on reading at least one of its objects. Each page
 * and sidebar item checks the object it needs.
 */
export default function WeldBoundLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { t } = useI18n();
  const { isInstalled, isLoading } = useAppAccess('weldbound');
  const canReadCampaigns = useCan('bound_campaigns:read');
  const canReadContacts = useCan('bound_contacts:read');
  const canReadTemplates = useCan('bound_templates:read');

  if (isLoading) return <RoutePendingSkeleton />;

  if (!isInstalled) {
    return <div className="flex h-screen items-center justify-center text-muted-foreground">{t.common.empty.appNotInstalled}</div>;
  }

  if (!canReadCampaigns && !canReadContacts && !canReadTemplates) {
    return <div className="flex h-screen items-center justify-center text-muted-foreground">{t.weldbound.noAccess}</div>;
  }

  return (
    <BreadcrumbProvider defaultBreadcrumbs={[{ label: t.weldbound.title, href: '/weldbound' }]}>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <AppHeader />
        <ModuleContent className="min-h-0 overflow-y-auto">{children}</ModuleContent>
      </div>
    </BreadcrumbProvider>
  );
}
