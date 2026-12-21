import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldInsightsLayout from '@/app/weldinsights/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';
import { INSIGHT_APPS } from '@/app/weldinsights/lib/insight-apps';

// Unauthenticated mirror of /weldinsights for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldinsights')({
  component: () => (
    <PreviewModuleShell appCode="weldinsights" alsoInstalled={INSIGHT_APPS.map((insight) => insight.app)} layout={WeldInsightsLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
