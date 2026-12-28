import type { ReactNode } from 'react';
import { createFileRoute, Outlet } from '@tanstack/react-router';
import { PermissionProvider } from '@weldsuite/permissions/react';
import { PreviewInstalledAppsProvider } from '@/contexts/preview-installed-apps-context';
import { PreviewModeProvider, type PreviewMode } from '@/contexts/preview-mode-context';
import { PlatformShell } from '@/components/layout/platform-shell';
import { previewInstalledApps } from '@/app/preview/help-docs/fixtures';
import { useCustomObjects } from '@/hooks/queries/use-custom-objects-queries';
import LayoutComponent from '@/app/weldobjects/layout';
import type { InstalledApp } from '@/lib/api/apps';

const PREVIEW_MODE: PreviewMode = { basePath: '/preview', token: 'preview' };

/**
 * `PreviewModuleShell` for WeldObjects: each active custom object is its own
 * app in the rail, so the preview's installed apps are the help preview's
 * plus the workspace's active objects (from `/api/custom-objects`, answered by
 * the shot's fixtures), as `useInstalledApps` merges them outside a preview.
 * The shell waits for them: the app-access guard sends `/objects/<slug>` home
 * when the object is not listed.
 */
function ObjectApps({ children }: Readonly<{ children: ReactNode }>) {
  const { data: objects, isLoading } = useCustomObjects({ status: 'active' });
  if (isLoading) return null;
  const apps: InstalledApp[] = [
    ...previewInstalledApps,
    ...(objects ?? []).map((object, index) => ({
      id: object.id,
      workspaceId: previewInstalledApps[0]!.workspaceId,
      appCode: object.slug,
      name: object.labelPlural,
      icon: object.icon,
      status: 'active',
      installedAt: previewInstalledApps[0]!.installedAt,
      displayOrder: previewInstalledApps.length + index,
      appType: 'object' as const,
    })),
  ];
  return <PreviewInstalledAppsProvider apps={apps}>{children}</PreviewInstalledAppsProvider>;
}

// Unauthenticated mirror of /objects (WeldObjects records) for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/objects')({
  component: () => (
    <PreviewModeProvider value={PREVIEW_MODE}>
      <ObjectApps>
        <PermissionProvider permissions={['*']} isLoading={false} role="OWNER">
          <div data-video-frame data-screenshot-frame className="h-screen w-screen overflow-hidden">
            <PlatformShell embedded>
              <LayoutComponent>
                <Outlet />
              </LayoutComponent>
            </PlatformShell>
          </div>
        </PermissionProvider>
      </ObjectApps>
    </PreviewModeProvider>
  ),
});
