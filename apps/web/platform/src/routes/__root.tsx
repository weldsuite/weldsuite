import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import { TaskDatesProvider } from '@/contexts/task-dates-context';
import { RootErrorFallback } from '@/components/root-error-fallback';
import { ApiClientProvider } from '@/lib/api/api-provider';
import { realtimeSocketUrl } from '@/lib/api/realtime-url';
import { QueryProvider } from '@/providers/query-provider';
import { ThemeProvider } from '@/providers/theme-provider';
import { I18nProvider } from '@/lib/i18n/provider';
// Registers the date-fns locales that load with a language: before the provider's first `loadLocale`.
import '@/lib/i18n/date-locale';
import { SettingsProvider } from '@/providers/settings-provider';
import { UnifiedNotificationProvider } from '@/contexts/unified-notification-context';
import { WorkspaceProvider } from '@/contexts/workspace-context';
import { PresenceProvider } from '@/contexts/presence-context';
import { TeamMemberPanelProvider } from '@/contexts/team-member-panel-context';
import { AppShellClient } from '@/components/app-shell-client';
import { PreferencesSync } from '@/components/preferences-sync';
import { LanguageFormatSync, WorkspaceFormatSync } from '@/lib/weldbooks/use-sync-workspace-format';
import { useIsAppInstalled } from '@/hooks/use-is-app-installed';
import { AccessibilityBridge } from '@/components/layout/accessibility-bridge';
import { WeldmeetLabelsBridge } from '@/components/layout/weldmeet-labels-bridge';
import { PrivateFilesAccess } from '@/components/private-files-access';
import { Toaster } from '@weldsuite/ui/components/sonner';
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RealtimeProvider, useRealtimeSync } from '@weldsuite/realtime/react';
import { PlatformPermissionProvider } from '@/providers/permission-provider';
import { useAuth } from '@/lib/auth';
import { platformSyncMap } from '@/lib/realtime/sync-map';
import { createBrowserCursorStore } from '@/lib/realtime/cursor-store';
import { DesktopSourcePicker } from '@/components/desktop/desktop-source-picker';
import { WeldPanelIdentifier } from '@/providers/weldpanel-identifier';
import { StepUpDialogHost } from '@/components/auth/step-up-dialog';
import { UsageLimitDialogHost } from '@/components/billing/usage-limit-dialog';
// Side-effect import: registers every object panel with the registry. Must
// run before <ObjectPanelHost /> (mounted inside AppShellClient) renders.
import '@/components/objects';

export interface RouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootComponent,
  errorComponent: RootErrorFallback,
});

/**
 * Publishes the workspace's money and date locale for the plain formatters.
 * Only for a signed-in member with a workspace selected: on the sign-in,
 * callback, public share and onboarding routes there is no workspace to read.
 */
function WorkspaceFormatBridge() {
  const { isSignedIn, orgId } = useAuth();
  return isSignedIn && orgId ? <SignedInWorkspaceFormat /> : null;
}

/**
 * The legal entity's locale where WeldBooks is installed; the UI language
 * elsewhere. The entities request is only sent with WeldBooks: a workspace
 * whose licence leaves it out answers APP_NOT_LICENSED, and the licence toast
 * would then show on every screen.
 */
function SignedInWorkspaceFormat() {
  const hasWeldbooks = useIsAppInstalled('weldbooks');
  return hasWeldbooks ? <WorkspaceFormatSync /> : <LanguageFormatSync />;
}

function RealtimeSyncBridge() {
  const { userId } = useAuth();
  const queryClient = useQueryClient();
  useRealtimeSync({
    queryClient,
    syncMap: platformSyncMap,
    currentUserId: userId || '',
  });
  return null;
}

/**
 * The realtime socket belongs to a signed-in member with a workspace selected:
 * its token is scoped to that workspace, so on the sign-in, callback,
 * workspace-picker and onboarding routes there is nothing to connect with.
 * There the provider gets an empty URL and keeps no client (it stays mounted,
 * so the app below is not remounted when the workspace arrives). `connectionKey`
 * reconnects on a workspace switch. An empty URL is also what a deployment
 * without realtime resolves to.
 */
function RealtimeProviderWrapper({ children }: Readonly<{ children: React.ReactNode }>) {
  const { getToken, isSignedIn, orgId } = useAuth();
  const stableGetToken = useCallback(async () => (await getToken()) || '', [getToken]);
  const active = Boolean(isSignedIn && orgId);
  // Cursor store is scoped per-workspace so switching orgs starts a fresh replay window.
  const cursorStore = createBrowserCursorStore(orgId || 'no-org');
  return (
    <RealtimeProvider
      url={active ? realtimeSocketUrl('/ws') : ''}
      getToken={stableGetToken}
      cursorStore={cursorStore}
      connectionKey={orgId || ''}
    >
      {children}
    </RealtimeProvider>
  );
}

function RootComponent() {
  return (
    <ApiClientProvider>
      <QueryProvider>
        <ThemeProvider>
          <I18nProvider>
            <PreferencesSync />
            <AccessibilityBridge>
              <WeldmeetLabelsBridge>
                <SettingsProvider>
                <TaskDatesProvider>
                  {/* Realtime must wrap the notification providers: the bell's
                      live `notification.<userId>` subscription (useTopic) reads
                      the workspace client from this context and silently gets
                      null when mounted above it. */}
                  <RealtimeProviderWrapper>
                    <UnifiedNotificationProvider>
                      <WorkspaceProvider>
                        <PlatformPermissionProvider>
                          <PresenceProvider>
                            <TeamMemberPanelProvider>
                              {/* Live entity sync: useRealtimeSync only.
                                  PlatformEventsProvider / useRealtimeQuerySync
                                  / dataEvents.initializeRealtimeBridge were
                                  stubs — removed in Phase 9. */}
                              <RealtimeSyncBridge />
                              {/* WeldPanel (WeldSuite's own analytics): who is signed in, and their workspace. */}
                              <WeldPanelIdentifier />
                              {/* The money and date locale every module's plain formatters read. */}
                              <WorkspaceFormatBridge />
                              <PrivateFilesAccess />
                              {/* Must stay mounted for the whole session: the
                                  shell denies screen-share requests whenever no
                                  picker is registered. */}
                              <DesktopSourcePicker />
                              <AppShellClient>
                                <Outlet />
                              </AppShellClient>
                              <Toaster />
                              {/* "Confirm it's you" before sensitive actions. */}
                              <StepUpDialogHost />
                              {/* "Monthly allowance reached" when a metered action answers 402. */}
                              <UsageLimitDialogHost />
                            </TeamMemberPanelProvider>
                          </PresenceProvider>
                        </PlatformPermissionProvider>
                      </WorkspaceProvider>
                    </UnifiedNotificationProvider>
                  </RealtimeProviderWrapper>
                </TaskDatesProvider>
                </SettingsProvider>
              </WeldmeetLabelsBridge>
            </AccessibilityBridge>
          </I18nProvider>
        </ThemeProvider>
      </QueryProvider>
    </ApiClientProvider>
  );
}
