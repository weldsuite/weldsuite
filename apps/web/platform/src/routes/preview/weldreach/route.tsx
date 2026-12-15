import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldreach/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';
import '@/lib/breadcrumbs/types';

// Unauthenticated mirror of /weldreach for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldreach')({
  staticData: { breadcrumb: { label: 'WeldReach' } },
  component: () => (
    <PreviewModuleShell appCode="weldreach" layout={LayoutComponent}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
