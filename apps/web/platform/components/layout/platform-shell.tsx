
import * as React from 'react';
import { AppSidebarClient } from '@/components/app-sidebar-client';
import { MobileNavWrapper } from './mobile-nav-wrapper';
import { useMiddleClickRows } from '@/lib/open-in-new-tab';
import { NavigationProgressBar } from './navigation-progress-bar';
import { SidebarProvider } from '@weldsuite/ui/components/sidebar';
import { UnifiedModuleSidebar } from './unified-module-sidebar';
import { MainContentArea } from './main-content-area';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { useUser, useOrganization, useOrganizationList } from '@/lib/auth';
import { useCurrentUserAvatar } from '@/hooks/use-member-avatar';
import { AppAccessGuard } from '@/components/app-access-guard';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';

/** The page content's landmark; the skip link moves focus here. */
const MAIN_CONTENT_ID = 'main-content';

function SkipToContentLink() {
  const { t } = useI18n();
  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      // Focus the landmark directly instead of following the hash, so the
      // router never sees a location change.
      onClick={(e) => {
        e.preventDefault();
        document.getElementById(MAIN_CONTENT_ID)?.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md focus:outline-none focus:ring-2 focus:ring-ring"
    >
      {t.common.a11y.skipToContent}
    </a>
  );
}

/**
 * Desktop app on Windows: the rounded corner where the title bar's line turns
 * into the panel's left border (8px, like the tabs). Drawn over the panel,
 * since the module sidebar is `fixed` and no ancestor could clip it.
 */
function DesktopPanelCorner() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed -top-px left-15 z-50 hidden size-[8px] desktop-windows:md:block bg-[radial-gradient(circle_at_100%_100%,transparent_7px,var(--border)_7.5px,var(--shell-chrome)_8.25px)]"
    />
  );
}

interface PlatformShellProps {
  children: React.ReactNode;
  /** Render inside a fixed-size frame (help doc screenshots) instead of full viewport. */
  embedded?: boolean;
}

export function PlatformShell({ children, embedded }: Readonly<PlatformShellProps>) {
  const {
    data: installedAppsData,
    isLoading: installedAppsLoading,
    isError: installedAppsFailed,
    refetch: refetchInstalledApps,
  } = useInstalledApps();
  useMiddleClickRows();
  const onRetryApps = installedAppsFailed ? () => void refetchInstalledApps() : undefined;
  const installedApps = React.useMemo(() => installedAppsData ?? [], [installedAppsData]);
  const { user } = useUser();
  // Your profile picture (settings), not the sign-in provider's.
  const avatar = useCurrentUserAvatar();
  const { organization } = useOrganization();
  const { userMemberships } = useOrganizationList({ userMemberships: true });

  const userInfo = user
    ? {
        name: user.fullName || user.firstName || '',
        email: user.emailAddresses[0]?.emailAddress || '',
        avatar,
      }
    : undefined;

  const currentWorkspace = organization
    ? {
        id: organization.id,
        name: organization.name,
      }
    : null;

  const workspaces =
    userMemberships?.data?.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
    })) || [];

  return (
    <MobileNavWrapper installedApps={installedApps} onRetryApps={onRetryApps}>
      {/* Shell: the whole viewport is a soft gray "chrome" backdrop that the
          transparent far-left rail shows; the module sidebar and the page
          content sit flush against it and each other, separated only by
          border lines. The tones (`--shell-chrome`, `--shell-panel`, in
          globals.css) derive from the
          theme tokens so this tracks light/dark automatically. The panel tone
          is the plain theme background (header, module sidebar, page content
          and object panels share the original surface colour — white in light
          mode, #1c1d1f in dark) and the chrome is only a slight tint of it.
          In dark mode the chrome is a fixed neutral #282828, the gray of
          ChatGPT's dark sidebar rail. */}
      <div
        data-app-shell
        className={cn(
          embedded ? 'relative h-full' : 'relative h-screen',
          'overflow-hidden bg-[var(--shell-chrome)]',
        )}
      >
        <SkipToContentLink />
        {!embedded && <DesktopPanelCorner />}
        {/* Global AppSidebar on the far left - fixed, hidden on mobile */}
        <div
          className={
            embedded
              ? 'hidden md:block fixed left-0 top-0 z-50 h-full'
              : 'hidden md:block fixed left-0 top-0 h-screen z-50'
          }
        >
          <AppSidebarClient
            installedApps={installedApps}
            appsLoaded={installedAppsData !== undefined && !installedAppsLoading}
            onRetryApps={onRetryApps}
          />
        </div>

        <MainContentArea embedded={embedded}>
          <SidebarProvider className="min-h-0 h-full">
            <div className="flex h-full w-full overflow-hidden">
              <UnifiedModuleSidebar
                user={userInfo}
                currentWorkspace={currentWorkspace}
                workspaces={workspaces}
                installedApps={installedApps}
              />
              {/* Slim top-edge progress bar for slow navigations. The page
                  itself stays mounted while the router works — swapping the
                  content for a spinner here (the old NavigationLoadingWrapper)
                  produced a spinner→skeleton→content triple flash. */}
              <NavigationProgressBar />
              {/* Page content, flush with the viewport edges (no inset card).
                  The module page inside renders its full-width header
                  followed by <ModuleContent>, which lays the content, object
                  panel(s) and drawers out as a flex row. */}
              <div className="relative flex flex-1 min-w-0 h-full">
                {/* The left border is the vertical divider: against the module
                    sidebar when it is open, against the rail when there is
                    none (App Store) or it is collapsed. */}
                <main
                  id={MAIN_CONTENT_ID}
                  tabIndex={-1}
                  className="relative z-10 flex flex-1 min-w-0 flex-col overflow-clip bg-[var(--shell-panel)] outline-none md:border-l md:border-border"
                >
                  <AppAccessGuard>
                    {children}
                  </AppAccessGuard>
                </main>
              </div>
            </div>
          </SidebarProvider>
        </MainContentArea>
      </div>
    </MobileNavWrapper>
  );
}
