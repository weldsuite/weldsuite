import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/social/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /social for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/social')({
  component: () => (
    <PreviewModuleShell appCode="social" layout={LayoutComponent}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
