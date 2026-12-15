import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldDriveLayout from '@/app/welddrive/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /welddrive for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/welddrive')({
  component: () => (
    <PreviewModuleShell appCode="welddrive" layout={WeldDriveLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
