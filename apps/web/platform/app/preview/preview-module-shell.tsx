'use client';

import type { ComponentType, ReactNode } from 'react';
import { PermissionProvider } from '@weldsuite/permissions/react';
import { PreviewInstalledAppsProvider } from '@/contexts/preview-installed-apps-context';
import { PreviewModeProvider, type PreviewMode } from '@/contexts/preview-mode-context';
import { PlatformShell } from '@/components/layout/platform-shell';
import { previewInstalledApps } from '@/app/preview/help-docs/fixtures';
import { appFromPathname } from '@/lib/apps/current-app';
import { usePathname } from '@/lib/router';

const PREVIEW_MODE: PreviewMode = { basePath: '/preview', token: 'preview' };

const APP_NAMES: Record<string, string> = {
  weldads: 'WeldAds',
  weldagent: 'WeldAgent',
  weldbooks: 'WeldBooks',
  weldbound: 'WeldBound',
  weldcall: 'WeldCall',
  weldcommerce: 'WeldCommerce',
  weldconnect: 'WeldConnect',
  welddrive: 'WeldDrive',
  weldforms: 'WeldForms',
  weldhr: 'WeldHR',
  weldinsights: 'WeldInsights',
  weldknow: 'WeldKnow',
  weldmeet: 'WeldMeet',
  weldmerge: 'WeldMerge',
  weldpanel: 'WeldPanel',
  weldpass: 'WeldPass',
  weldreach: 'WeldReach',
  weldsign: 'WeldSign',
  social: 'WeldSocial',
  weldsocial: 'WeldSocial',
  weldstash: 'WeldStash',
  weldvpn: 'WeldVPN',
};

/** The preview apps, with each of `codes` the list lacks added at the end. */
function appsWith(codes: readonly string[]) {
  const apps = [...previewInstalledApps];
  for (const appCode of codes) {
    if (apps.some((app) => app.appCode === appCode)) continue;
    apps.push({
      ...previewInstalledApps[0]!,
      id: appCode,
      appCode,
      name: APP_NAMES[appCode] ?? appCode,
      displayOrder: apps.length,
    });
  }
  return apps;
}

/**
 * Every permission, checked against the module in the URL as the platform's
 * `PlatformPermissionProvider` does: some screens show their app's own parts
 * (a product's variants and prices in WeldCommerce) only inside that app.
 * Rendered inside `PreviewModeProvider`, so the path has no `/preview`.
 */
function PreviewPermissions({ children }: Readonly<{ children: ReactNode }>) {
  const app = appFromPathname(usePathname());
  return (
    <PermissionProvider permissions={['*']} isLoading={false} role="OWNER" app={app}>
      {children}
    </PermissionProvider>
  );
}

/**
 * Mounts a real module under `/preview/<module>/*` without a session, for
 * help-doc screenshots: `src/routes/preview/<module>/route.tsx` wraps its
 * `<Outlet />` in this shell with the module's own layout, and the child
 * routes render the module's own pages.
 *
 * The API is answered by whatever stands in for the backend: in
 * `apps/web/docs/scripts/capture-screenshots.mjs` that is the shot's Playwright
 * fixtures (`apps/web/docs/scripts/screenshots/<module>.mjs`); opened directly
 * in a browser the requests fail and the lists stay empty.
 */
export function PreviewModuleShell({
  appCode,
  alsoInstalled = [],
  layout: Layout,
  children,
}: Readonly<{
  /** The module's app code, added to the left rail when the preview apps lack it. */
  appCode?: string;
  /** Other apps the screen needs installed (WeldInsights shows a section per installed app). */
  alsoInstalled?: readonly string[];
  /** The module's layout (`@/app/<module>/layout`), when it has one. */
  layout?: ComponentType<{ children: ReactNode }>;
  children: ReactNode;
}>) {
  return (
    <PreviewModeProvider value={PREVIEW_MODE}>
      <PreviewInstalledAppsProvider apps={appsWith(appCode ? [appCode, ...alsoInstalled] : alsoInstalled)}>
        <PreviewPermissions>
          <div data-video-frame data-screenshot-frame className="h-screen w-screen overflow-hidden">
            <PlatformShell embedded>{Layout ? <Layout>{children}</Layout> : children}</PlatformShell>
          </div>
        </PreviewPermissions>
      </PreviewInstalledAppsProvider>
    </PreviewModeProvider>
  );
}
