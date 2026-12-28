import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldVpnLayout from '@/app/weldvpn/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldvpn for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldvpn')({
  component: () => (
    <PreviewModuleShell appCode="weldvpn" layout={WeldVpnLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
