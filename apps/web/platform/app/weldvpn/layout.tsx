import { useCan } from '@weldsuite/permissions/react';
import { AppHeader } from '@/components/layout/app-header';
import { ModuleContent } from '@/components/layout/module-content';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import { useAppAccess } from '@/hooks/use-app-access';
import { useI18n } from '@/lib/i18n/provider';

/** WeldVPN layout: gated on the app and `vpn:read`. */
export default function WeldVpnLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { t } = useI18n();
  const { isInstalled, isLoading } = useAppAccess('weldvpn');
  const canRead = useCan('vpn:read');

  if (isLoading) return <RoutePendingSkeleton />;
  if (!isInstalled || !canRead) {
    return (
      <div className="flex h-screen items-center justify-center text-muted-foreground">
        {isInstalled ? t.weldvpn.noAccess : t.common.empty.appNotInstalled}
      </div>
    );
  }

  return (
    <BreadcrumbProvider defaultBreadcrumbs={[{ label: 'WeldVPN', href: '/weldvpn' }]}>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <AppHeader />
        <ModuleContent className="min-h-0">{children}</ModuleContent>
      </div>
    </BreadcrumbProvider>
  );
}
