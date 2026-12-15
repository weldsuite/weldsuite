import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldBooksLayout from '@/app/weldbooks/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldbooks for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldbooks')({
  component: () => (
    <PreviewModuleShell appCode="weldbooks" layout={WeldBooksLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
