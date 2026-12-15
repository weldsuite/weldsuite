import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldPassLayout from '@/app/weldpass/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';
import '@/lib/breadcrumbs/types';

// Unauthenticated mirror of /weldpass for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldpass')({
  staticData: { breadcrumb: { label: 'WeldPass' } },
  component: () => (
    <PreviewModuleShell appCode="weldpass" layout={WeldPassLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
