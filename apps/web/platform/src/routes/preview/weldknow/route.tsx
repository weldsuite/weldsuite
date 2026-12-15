import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldKnowLayout from '@/app/weldknow/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldknow for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldknow')({
  component: () => (
    <PreviewModuleShell appCode="weldknow" layout={WeldKnowLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
