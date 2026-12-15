import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldStashLayout from '@/app/weldstash/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /weldstash for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldstash')({
  component: () => (
    <PreviewModuleShell appCode="weldstash" layout={WeldStashLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
