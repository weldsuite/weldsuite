import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldCommerceLayout from '@/app/weldcommerce/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldcommerce for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldcommerce')({
  component: () => (
    <PreviewModuleShell appCode="weldcommerce" layout={WeldCommerceLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
