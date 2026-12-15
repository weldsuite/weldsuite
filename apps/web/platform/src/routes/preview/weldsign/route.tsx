import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldSignLayout from '@/app/weldsign/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldsign for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldsign')({
  component: () => (
    <PreviewModuleShell appCode="weldsign" layout={WeldSignLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
