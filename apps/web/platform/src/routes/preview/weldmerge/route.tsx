import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldMergeLayout from '@/app/weldmerge/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldmerge for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldmerge')({
  component: () => (
    <PreviewModuleShell appCode="weldmerge" layout={WeldMergeLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
