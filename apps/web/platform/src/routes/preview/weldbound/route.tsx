import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldbound/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';
import '@/lib/breadcrumbs/types';

// Unauthenticated mirror of /weldbound for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldbound')({
  staticData: { breadcrumb: { label: 'WeldBound' } },
  component: () => (
    <PreviewModuleShell appCode="weldbound" layout={LayoutComponent}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
