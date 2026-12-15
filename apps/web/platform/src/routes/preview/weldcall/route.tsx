import type { ReactNode } from 'react';
import { createFileRoute, Outlet } from '@tanstack/react-router';
import WeldCallLayout from '@/app/weldcall/layout';
import { PreviewModuleShell } from '@/app/preview/preview-module-shell';
import { GlobalCallPanel } from '@/components/weldcrm/calls/global-call-panel';
import { CallProvider } from '@/contexts/call-context';

// WeldCall reads the dialer state from CallProvider, and the dialer is the
// GlobalCallPanel: both are mounted by the signed-in app shell.
function PreviewWeldCallLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <CallProvider>
      <WeldCallLayout>{children}</WeldCallLayout>
      <GlobalCallPanel />
    </CallProvider>
  );
}

// Unauthenticated mirror of /weldcall for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldcall')({
  component: () => (
    <PreviewModuleShell appCode="weldcall" layout={PreviewWeldCallLayout}>
      <Outlet />
    </PreviewModuleShell>
  ),
});
