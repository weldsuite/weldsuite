import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldHrLayout from '@/app/weldhr/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';
import '@/lib/breadcrumbs/types';

// Unauthenticated mirror of /weldhr for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldhr')({
  staticData: { breadcrumb: { label: 'WeldHR' } },
  component: () => (
    <PreviewModuleShell appCode="weldhr" layout={WeldHrLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
