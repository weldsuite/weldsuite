import { AuthLoaded, AuthProvider, useOrganizationList } from '@weldsuite/mobile-platform/auth';
import { DefaultTheme, ThemeProvider as NavigationThemeProvider } from 'expo-router/react-navigation';
import { Observe, ObserveRoot } from 'expo-observe';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View, ActivityIndicator, Text } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import * as SplashScreen from 'expo-splash-screen';
import 'react-native-reanimated';

import { hideAppSplash } from '@/utils/splash';

import { AuthSessionProvider, useAuthSession } from '@weldsuite/mobile-ui/contexts/AuthContext';
import { ServerRuntimeGate } from '@weldsuite/mobile-ui/components/ServerRuntimeGate';
import { ThemeProvider, useTheme } from '@weldsuite/mobile-ui/contexts/ThemeContext';
import { ToastProvider } from '@weldsuite/mobile-ui/contexts/ToastContext';
import { AnalyticsProvider } from '@weldsuite/mobile-ui/contexts/AnalyticsContext';
import { ErrorBoundary } from '@weldsuite/mobile-ui/components/ErrorBoundary';
import { WorkspaceProvider } from '@weldsuite/mobile-ui/contexts/WorkspaceContext';
import { InstalledAppsProvider } from '@weldsuite/mobile-ui/contexts/InstalledAppsContext';

import { appApi, appApiClient, setAppApiTokenGetter } from '@/services/app-api';
import { NotificationProvider } from '@/contexts/NotificationContext';
import { RealtimeProvider } from '@/providers/realtime-provider';
import { I18nProvider, useI18n } from '@/lib/i18n';
import { APP, BUILD } from '@/lib/server';

// Must run before any screen mounts — enables per-route TTR/TTI in Observe.
Observe.configure({
  integrations: { 'expo-router': true },
});

SplashScreen.preventAutoHideAsync().catch(() => {});

function AuthGuard({ children }: Readonly<{ children: React.ReactNode }>) {
  const { user, isLoading, getCredentials, organizationId } = useAuthSession();
  const { t } = useI18n();
  const router = useRouter();
  const segments = useSegments();
  const { setActive, userMemberships, isLoaded: isOrgListLoaded } = useOrganizationList({
    userMemberships: { infinite: true },
  });

  // Auto-select first org if user has memberships but none active
  useEffect(() => {
    if (user && !organizationId && isOrgListLoaded && setActive && userMemberships?.data?.length) {
      setActive({ organization: userMemberships.data[0].organization.id });
    }
  }, [user, organizationId, isOrgListLoaded, setActive, userMemberships?.data]);

  // app-api token wiring — the client re-reads on every request, so the
  // token stays fresh across session refreshes. The JWT carries the active
  // org, which app-api uses to resolve the tenant DB.
  useEffect(() => {
    if (user) {
      setAppApiTokenGetter(async () => {
        const credentials = await getCredentials();
        return credentials?.accessToken || null;
      });
    } else {
      setAppApiTokenGetter(null);
    }
  }, [user, getCredentials]);

  // Route guard
  useEffect(() => {
    if (isLoading) return;
    if (user && !isOrgListLoaded) return;

    const inAuthGroup = segments[0] === 'authorisation';
    const inNoWorkspace = segments[0] === 'no-workspace';

    if (!user && !inAuthGroup) {
      router.replace('/authorisation');
      return;
    }

    if (user) {
      const hasOrg = userMemberships?.data && userMemberships.data.length > 0;

      if (!hasOrg && !inNoWorkspace) {
        router.replace('/no-workspace');
        return;
      }

      if (hasOrg && (inAuthGroup || inNoWorkspace)) {
        router.replace('/(tabs)');
      }
    }
  }, [user, isLoading, isOrgListLoaded, userMemberships?.data, segments, router]);

  if (isLoading || (user && !isOrgListLoaded)) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#fff' }}>
        <ActivityIndicator size="large" color="#8B5CF6" />
        <Text style={{ marginTop: 16, color: '#666' }}>{t.common.loading}</Text>
      </View>
    );
  }

  return <>{children}</>;
}

const workspaceApi = {
  // The API has no single "current workspace" endpoint; returning a failure
  // lets WorkspaceProvider fall back to the session's active workspace (the
  // source of truth for which workspace is current).
  getCurrentWorkspace: () => Promise.resolve({ success: false as const }),
  getUserWorkspaces: async () => {
    try {
      const { data: workspaces } = await appApi.workspaces.list();
      // WorkspaceProvider expects WorkspaceWithMembership[]. WorkspaceSummary.id
      // is what setActive/switchWorkspace expects: `workspaces.id` on WeldID
      // (membership mode), the organization id where the token names one.
      const mapped = workspaces.map((w) => ({
        id: w.id,
        clerkOrgId: w.id,
        name: w.name,
        slug: w.slug,
        imageUrl: w.imageUrl ?? undefined,
        isActive: true,
        role: w.role,
        membershipStatus: 'active',
      }));
      return { success: true as const, data: mapped };
    } catch {
      return { success: false as const, data: [] };
    }
  },
};

const installedAppsApi = {
  getInstalledApps: async () => {
    try {
      // Returns { data: string[] } of installed app codes — map to InstalledApp[].
      const { data: codes } = await appApiClient.get<{ data: string[] }>('/dashboard/installed-apps');
      return (codes ?? []).map((code, i) => ({
        id: code,
        workspaceId: '',
        appCode: code,
        name: code,
        status: 'active',
        displayOrder: i,
      }));
    } catch {
      return [];
    }
  },
};

function AppStack() {
  const { theme, colors } = useTheme();
  const navigationTheme = {
    ...DefaultTheme,
    dark: theme === 'dark',
    colors: { ...DefaultTheme.colors, primary: colors.text, background: colors.background, card: colors.cardBackground, text: colors.text, border: colors.divider, notification: colors.text },
  };

  return (
    <ToastProvider>
      <NotificationProvider>
        <InstalledAppsProvider api={installedAppsApi}>
          <WorkspaceProvider api={workspaceApi}>
            <NavigationThemeProvider value={navigationTheme}>
              <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
              <AuthGuard>
                <RealtimeProvider>
                  <Stack screenOptions={{ headerShown: false }}>
                    <Stack.Screen name="authorisation" />
                    <Stack.Screen name="sso-callback" />
                    <Stack.Screen name="no-workspace" options={{ animation: 'fade', animationDuration: 200, gestureEnabled: false }} />
                    <Stack.Screen name="(tabs)" options={{ animation: 'fade', animationDuration: 150 }} />
                    <Stack.Screen
                      name="compose"
                      options={{ presentation: 'modal', animation: 'slide_from_bottom', gestureEnabled: true }}
                    />
                    <Stack.Screen
                      name="post/[id]"
                      options={{ presentation: 'card', animation: 'slide_from_right', gestureEnabled: true, gestureDirection: 'horizontal', fullScreenGestureEnabled: true }}
                    />
                    <Stack.Screen name="analytics" options={{ animation: 'slide_from_right', gestureEnabled: true, gestureDirection: 'horizontal', fullScreenGestureEnabled: true }} />
                    <Stack.Screen name="accounts" options={{ animation: 'slide_from_right', gestureEnabled: true, gestureDirection: 'horizontal', fullScreenGestureEnabled: true }} />
                    <Stack.Screen name="campaigns" options={{ animation: 'slide_from_right', gestureEnabled: true, gestureDirection: 'horizontal', fullScreenGestureEnabled: true }} />
                    <Stack.Screen name="settings" options={{ animation: 'slide_from_right', gestureEnabled: true, gestureDirection: 'horizontal', fullScreenGestureEnabled: true }} />
                  </Stack>
                </RealtimeProvider>
              </AuthGuard>
            </NavigationThemeProvider>
          </WorkspaceProvider>
        </InstalledAppsProvider>
      </NotificationProvider>
    </ToastProvider>
  );
}

function AuthenticatedApp() {
  return (
    <AuthSessionProvider>
      <AnalyticsProvider>
        <ThemeProvider>
          <AppStack />
        </ThemeProvider>
      </AnalyticsProvider>
    </AuthSessionProvider>
  );
}

// Boots the runtime (which server, who signs people in) in the app's language,
// before anything below reads it.
function ServerGate({ children }: Readonly<{ children: React.ReactNode }>) {
  const { language } = useI18n();
  return (
    <ServerRuntimeGate app={APP} build={BUILD} language={language} accentColor="#8B5CF6" onFailed={hideAppSplash}>
      {children}
    </ServerRuntimeGate>
  );
}

function RootLayout() {
  useEffect(() => {
    const safety = setTimeout(() => hideAppSplash(), 5000);
    return () => clearTimeout(safety);
  }, []);

  return (
    <I18nProvider>
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <ErrorBoundary>
          {/* Which server (WeldSuite EU or self-hosted; WeldSocial has left
              WeldSuite cloud) and its sign-in: WeldID on EU, the server's
              OIDC provider on a self-hosted install. */}
          <ServerGate>
            <AuthProvider>
              <AuthLoaded>
                <AuthenticatedApp />
              </AuthLoaded>
            </AuthProvider>
          </ServerGate>
        </ErrorBoundary>
      </KeyboardProvider>
    </GestureHandlerRootView>
    </I18nProvider>
  );
}

export default ObserveRoot.wrap(RootLayout);
