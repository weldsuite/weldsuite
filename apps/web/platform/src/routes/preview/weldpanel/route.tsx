import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldPanelLayout from '@/app/weldpanel/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldpanel for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldpanel')({
  component: () => (
    <PreviewModuleShell appCode="weldpanel" layout={WeldPanelLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
