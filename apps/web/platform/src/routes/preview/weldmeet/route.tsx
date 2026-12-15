import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldMeetLayout from '@/app/weldmeet/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldmeet for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldmeet')({
  component: () => (
    <PreviewModuleShell appCode="weldmeet" layout={WeldMeetLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
