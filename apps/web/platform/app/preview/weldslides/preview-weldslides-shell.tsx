'use client';

import type { ReactNode } from 'react';
import { PermissionProvider } from '@weldsuite/permissions/react';
import { PreviewInstalledAppsProvider } from '@/contexts/preview-installed-apps-context';
import { PreviewModeProvider, type PreviewMode } from '@/contexts/preview-mode-context';
import { PlatformShell } from '@/components/layout/platform-shell';
import WeldSlidesLayout from '@/app/weldslides/layout';
import { previewInstalledApps } from '@/app/preview/help-docs/fixtures';

const PREVIEW_MODE: PreviewMode = { basePath: '/preview', token: 'preview' };

const PREVIEW_APPS = [
  ...previewInstalledApps,
  { ...previewInstalledApps[0]!, id: 'weldslides', appCode: 'weldslides', name: 'WeldSlides', displayOrder: previewInstalledApps.length },
];

/**
 * Mounts the real WeldSlides module under `/preview/weldslides/*` without a
 * session, for support videos and help screenshots. Decks are kept in this
 * browser under a "preview" workspace.
 */
export function PreviewWeldSlidesShell({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <PreviewModeProvider value={PREVIEW_MODE}>
      <PreviewInstalledAppsProvider apps={PREVIEW_APPS}>
        <PermissionProvider permissions={['*']} isLoading={false} role="OWNER">
          <div data-video-frame data-screenshot-frame className="h-screen w-screen overflow-hidden">
            <PlatformShell embedded>
              <WeldSlidesLayout>{children}</WeldSlidesLayout>
            </PlatformShell>
          </div>
        </PermissionProvider>
      </PreviewInstalledAppsProvider>
    </PreviewModeProvider>
  );
}
