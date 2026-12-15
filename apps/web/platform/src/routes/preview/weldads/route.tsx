import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldads/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';
import '@/lib/breadcrumbs/types';

// Unauthenticated mirror of /weldads for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldads')({
  staticData: { breadcrumb: { label: 'WeldAds' } },
  component: () => (
    <PreviewModuleShell appCode="weldads" layout={LayoutComponent}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
