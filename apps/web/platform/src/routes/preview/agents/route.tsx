import { createFileRoute, Outlet } from '@tanstack/react-router';
import AgentsLayout from '@/app/agents/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of /agents for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/agents')({
  component: () => (
    <PreviewModuleShell appCode="weldagent" layout={AgentsLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
