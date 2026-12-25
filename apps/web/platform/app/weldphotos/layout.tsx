import { useCan } from '@weldsuite/permissions/react';
import { AppHeader } from '@/components/layout/app-header';
import { ModuleContent } from '@/components/layout/module-content';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import { useAppAccess } from '@/hooks/use-app-access';
import { useI18n } from '@/lib/i18n/provider';
import { PhotoUploadProvider } from './upload-context';

/** WeldPhotos layout: gated on the app and `photos:read`; an upload goes on while the person moves between its pages. */
export default function WeldPhotosLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { t } = useI18n();
  const { isInstalled, isLoading } = useAppAccess('weldphotos');
  const canRead = useCan('photos:read');

  if (isLoading) return <RoutePendingSkeleton />;
  if (!isInstalled || !canRead) {
    return (
      <div className="flex h-screen items-center justify-center text-muted-foreground">
        {isInstalled ? t.weldphotos.noAccess : t.common.empty.appNotInstalled}
      </div>
    );
  }

  return (
    <BreadcrumbProvider defaultBreadcrumbs={[{ label: 'WeldPhotos', href: '/weldphotos' }]}>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <AppHeader />
        <ModuleContent className="min-h-0">
          <PhotoUploadProvider>{children}</PhotoUploadProvider>
        </ModuleContent>
      </div>
    </BreadcrumbProvider>
  );
}
