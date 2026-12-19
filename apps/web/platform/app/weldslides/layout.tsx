import { useCan } from '@weldsuite/permissions/react';
import { AppHeader } from '@/components/layout/app-header';
import { ModuleContent } from '@/components/layout/module-content';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import { useAppAccess } from '@/hooks/use-app-access';
import { isFullScreenWorkspacePath } from '@/lib/full-screen-paths';
import { useI18n } from '@/lib/i18n/provider';
import { usePathname } from '@/lib/router';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';

/**
 * WeldSlides layout: breadcrumb root, `AppHeader`, `ModuleContent`, gated on
 * the app being installed and the `presentations:read` permission. The
 * slideshow and presenter windows get the gate only: no header to tab into
 * behind the slides.
 */
export default function WeldSlidesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { t } = useI18n();
  const { isInstalled, isLoading } = useAppAccess('weldslides');
  const canRead = useCan('presentations:read');
  const fullScreen = isFullScreenWorkspacePath(usePathname());

  if (isLoading) return <RoutePendingSkeleton />;

  if (!isInstalled) {
    return <div className="flex h-screen items-center justify-center text-muted-foreground">{t.common.empty.appNotInstalled}</div>;
  }

  if (!canRead) {
    return <div className="flex h-screen items-center justify-center text-muted-foreground">{t.weldslides.noAccess}</div>;
  }

  if (fullScreen) return <>{children}</>;

  return (
    <BreadcrumbProvider defaultBreadcrumbs={[{ label: t.weldslides.breadcrumb.home, href: '/weldslides' }]}>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <AppHeader />
        <ModuleContent className="min-h-0 overflow-y-auto">{children}</ModuleContent>
      </div>
    </BreadcrumbProvider>
  );
}
