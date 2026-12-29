import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/home-page';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';

// Unauthenticated mirror of Home for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/')({
  component: () => (
    <PreviewModuleShell appCode="weldagent">
      <PageComponent />
    </PreviewModuleShell>
  ),
});
