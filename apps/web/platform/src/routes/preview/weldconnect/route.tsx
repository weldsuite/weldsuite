import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldConnectLayout from '@/app/weldconnect/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldconnect for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldconnect')({
  component: () => (
    <PreviewModuleShell appCode="weldconnect" layout={WeldConnectLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
